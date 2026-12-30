---
title: "Patching End-of-Life BMC Firmware from Scratch: Reverse Engineering and
  Fixing Five CVEs in HPE iLO 4 v2.82"
slug: hpe-ilo4-v282-firmware-patching
pubDate: 2026-12-30T01:06:26.707Z
description: Reverse engineering HPE iLO 4 v2.82 ARM firmware to fix
  CVE-2026-65206 and four more CVEs using minimal W^X-safe patches verified on
  ProLiant hardware.
tags:
  - firmware-security
  - reverse-engineering
  - hpe-ilo4
  - arm
  - bmc
  - vulnerability-research
seo_checklist:
  keyword_in_title: true
  keyword_in_meta: true
  keyword_in_slug: true
  meta_length: true
  word_count: true
  subheadings_used: true
---
*By Komeyl Kalhorinia*

Out-of-band management controllers sit beneath the operating system, own the host's power rails and virtual media, and stay reachable on the management network even when the server is powered off. When a critical vulnerability hits an end-of-life Baseboard Management Controller (BMC) whose vendor only ships fixes for newer generations, defenders face an unpleasant choice: retire working hardware immediately, rely solely on network segmentation, or reverse-engineer the firmware and patch the binary themselves.

In their [Lights Out](https://www.runzero.com/blog/lights-out-exposed/) BMC security research, HD Moore and the runZero research team disclosed a set of critical and high-severity vulnerabilities affecting HPE iLO controllers. HPE released official firmware updates for iLO 5 and newer generations, leaving end-of-life **HPE iLO 4 v2.82** (`CP053894`) unpatched.

This write-up is **not** a vulnerability discovery claim; full credit for discovering and disclosing these flaws belongs to HD Moore and runZero. Instead, this post documents the downstream defensive engineering work: locating five of those disclosed vulnerabilities inside the official iLO 4 v2.82 ARM firmware, writing minimal in-place binary patches, building a deterministic Python 3 LZSS repacking pipeline, solving a strict `W^X` constraint in GreenHills Integrity RTOS, and validating remediation on physical ProLiant Gen8 lab hardware using runZero's [`oobscan`](https://github.com/runZeroInc/oobscan):

- [**CVE-2026-65206**](https://www.runzero.com/advisories/hpe-ilo-type-confusion-cve-2026-65206/): Unauthenticated RMCP+ IPMI administrator bypass via payload-type confusion
- [**CVE-2026-65205**](https://www.runzero.com/advisories/hpe-ilo-ipmi-session-injection-cve-2026-65205/): Missing integrity and confidentiality enforcement on active RMCP+ sessions
- [**CVE-2026-65204**](https://www.runzero.com/advisories/hpe-ilo-preauth-overflow-ssh-cve-2026-65204/): Pre-authentication SSH transport packet-length signedness overflow
- [**CVE-2026-65207**](https://www.runzero.com/advisories/hpe-ilo-truncated-json-unicode-escape-dos-cve-2026-65207/): Infinite loop on truncated JSON `\u` Unicode escapes across 8 static copies
- [**CVE-2026-65209**](https://www.runzero.com/advisories/hpe-ilo-redfish-nested-json-dos-cve-2026-65209/): Unbounded recursion in Redfish's `jsoncpp` parser causing HTTPS denial of service

Along the way, building a safe flashing workflow uncovered two instructive low-level realities: a bitmask quirk in HPE's own `flash_ilo4 --direct` utility that can silently erase both kernels if given a trimmed image slice, and a strict `W^X` policy on `.data` inside GreenHills Integrity RTOS that forced a cleaner, stateless `.text` patch design.

> **Research Scope:** All experiments were carried out on an isolated lab ProLiant Gen8 unit with physical recovery available. No proprietary HPE firmware binaries, signing material, or weaponized exploit scripts are distributed. Because custom firmware lacks HPE's private signing key, lab images disable internal image-signature checks and are intended for controlled defensive research only.

---

## 1. Firmware Layout and Dual-Layer Cryptographic Trust

HPE iLO 4 runs on a dedicated ARM processor executing the **GreenHills Integrity RTOS**. Extracting the official Linux package (`CP053894.scexe`) produces `ilo4_282.bin`, an exact `0x1001b16`-byte (`16,784,150`-byte) image with two independent RSA verification layers:

1. **Outer package wrapper (`0x000000..0x001b15`, `0x1b16` bytes):** An `HP Signed File` text fingerprint signed with **RSA-2048 / SHA-256** (`256`-byte signature), three embedded 2048-bit X.509 certificates, and the `HPIMAGE` container header.
2. **16 MiB SPI flash payload (`0x001b16..0x1001b15`, `0x1000000` bytes):** The raw layout programmed directly onto the 16 MiB SPI flash chip (`Macronix M25L128` on the test board).

```text
File Offset    SPI Offset    Size        Component
------------   -----------   ---------   -------------------------------
0x0000000      (wrapper)     0x001b16    HP Signed File (RSA-2048) + HPIMAGE
0x0001b16      0x000000      0x000440    BOOTLOADER_HDR (RSA-4096 sig for ELF)
0x0001f56      0x000440      ~13.8 MiB   Userland ELF (custom LZSS stream)
0x0ef1b16      0xef0000      ~512 KiB    Main RTOS Kernel (hdr + LZSS)
0x0f71b16      0xf70000      ~512 KiB    Recovery RTOS Kernel (hdr + LZSS)
0x0ff1b16      0xff0000      0x010000    ARM Bootloader (HIVECS 0xffff0000)
0x10016d2      0xfffbbc      0x000404    SIGN_PARAMS (RSA-4096 pubkey, e=65537)
```

Inside the SPI image, the bootloader, both kernels, and the firmware update manager (`fum`) verify component digests using **RSA-4096 / SHA-512**. Inspecting `SIGN_PARAMS` at SPI `0xfffbbc` confirms the structure directly: a little-endian bit-length word `0x00001000` (`4096` bits), a `512`-byte modulus, and a `512`-byte public exponent ending in `0x00010001` (`65537`). Each internal component header carries a `512`-byte RSA-4096 signature at offset `+0x40`.

### Deterministic Python 3 Pipeline and Bit-Exact LZSS Verification

Foundational public work on the iLO 4 firmware format comes from Airbus SecLab's [`ilo4_toolbox`](https://github.com/airbus-seclab/ilo4_toolbox), which targeted Python 2 and older v2.50 offsets. Using that format knowledge as a reference point, I wrote a standalone, deterministic Python 3 pipeline for v2.82 to parse all headers, decompress and recompress HPE's custom LZSS streams, assert exact expected bytes before every patch, and repack the `0x1001b16`-byte image.

Because a single off-by-one bug in LZSS recompression bricks the controller at early boot, I disassembled both ARM LZSS decompressors in [Ghidra](https://github.com/NationalSecurityAgency/ghidra) (`0xffff2024` in the bootloader and `0x20031198` in the kernel) and wrote a bit-exact Python emulator of the ARM loop. Every repacked component must decompress byte-for-byte identically through that emulator before any image is staged for hardware:

| LZSS Component | Official (B) | Patched 5-CVE (B) | Delta (B) |
| --- | --- | --- | --- |
| Userland ELF | 13,838,291 | 13,916,770 | +78,479 |
| Main Kernel | 486,337 | 487,867 | +1,530 |
| Recovery Kernel | 486,337 | 487,867 | +1,530 |
| Full Image | 16,784,150 | 16,784,150 | 0 |

All three recompressed components fit comfortably inside their existing flash partitions with zero header shifts and unchanged version string (`2.82`).

---

## 2. Binary Analysis and Minimal ARM Patches

Every fix follows the same engineering rule: locate the exact vulnerable code path in v2.82, patch in place where possible, audit the full ELF for statically linked duplicate copies, and verify each change against Before/After hardware behavior.

In total, the standalone 5-CVE build modifies **38 ARM sites** across **204 span bytes** (**109 differing bytes** before compression).

---

### 2.1 CVE-2026-65206: RMCP+ Open Session Payload-Type Confusion

As detailed in the [runZero advisory for CVE-2026-65206](https://www.runzero.com/advisories/hpe-ilo-type-confusion-cve-2026-65206/), IPMI 2.0 RMCP+ session setup begins with an **Open Session Request** (payload type `0x10`) carrying three 8-byte algorithm records:

- Slot `0`: Authentication (`payload_type = 0x00`)
- Slot `1`: Integrity (`payload_type = 0x01`)
- Slot `2`: Confidentiality (`payload_type = 0x02`)

In v2.82's `.bmc.elf.text` (base VA `0x1ed3000`), the RMCP+ dispatcher at `0x1ef2150` routes Open Session packets through `0x1ef4610` into a 3-iteration loop at `0x1ef4578`. On each iteration, register `sl` holds the positional slot index (`0`, `1`, `2`), `r5` points to the current 8-byte record, and `r0` holds the record's declared type byte (`[r5]`).

In assembly, the validation-vs-storage mismatch looks like this:

```text
Incoming Slot 0 record:  type=0x02 (Confidentiality), len=8, algo=0x00 (None)

  1. Inline guard:  cmp r0, #0        -> FALSE (0x02 != 0x00) -> skips auth=0 ban
  2. Validator:     rmcpplus_alg_supp -> checks type 0x02, algo 0x00 -> VALID
  3. Storage:       writes algo 0x00 into slot[sl=0] -> auth_algo = RAKP-none
```

Here is the vulnerable instruction sequence at `0x1ef459c` (file offset `0x9cebc0`):

```asm
; .bmc.elf.text @ 0x1ef459c (BEFORE)
; r0 = declared payload type [r5], sl = positional slot index (0..2)
0x1ef459c: 00 00 50 e3   cmp     r0, #0
0x1ef45a0: 03 10 d5 05   ldrbeq  r1, [r5, #3]    ; record length
0x1ef45a4: 08 00 51 03   cmpeq   r1, #8
0x1ef45a8: 04 10 d5 05   ldrbeq  r1, [r5, #4]    ; algorithm ID
0x1ef45ac: 3f 00 11 03   tsteq   r1, #0x3f       ; skipped if r0 != 0
```

Because `cmp r0, #0` only guards records that *claim* to be type `0x00`, placing a valid "no encryption" Confidentiality record (`0x02 / len 8 / algo 0x00`) in slot 0 skips the auth-algorithm-0 check, passes `rmcpplus_alg_supp` (`0x1ef4434`), and installs `RAKP-none` into the authentication slot.

#### Primary Patch and Zero-Length Hardening (5 Sites)

Replacing the five instructions at `0x1ef459c` binds every record's declared type (`r0`) strictly to its positional slot (`sl`):

```asm
; .bmc.elf.text @ 0x1ef459c (AFTER)
0x1ef459c: 0a 00 50 e1   cmp     r0, sl          ; require type == slot
0x1ef45a0: 00 00 00 1a   bne     0x1ef45a8       ; mismatch -> reject
0x1ef45a4: 03 00 00 ea   b       0x1ef45b8       ; match -> validate
0x1ef45a8: 03 00 a0 e3   mov     r0, #3          ; status 0x03 invalid type
0x1ef45ac: e0 ad 1b e9   ldmdb   fp, {r5-r8,sl,fp,sp,pc}
```

While auditing `rmcpplus_alg_supp` (`0x1ef4434`) to verify edge cases around the patch, a secondary defect appeared: zero-length algorithm records (`len == 0`) took early shortcut branches instead of returning the standard RMCP+ error codes (`4`, `5`, `0x10`), and a `r8 == 0` branch at `0x1ef45d0` could skip error handling. Replacing those four shortcut branches with ARM `NOP` (`00 00 a0 e1`) closes the zero-length path cleanly:

| Sub-Site | VA | File Offset | Original | Patched |
| --- | --- | --- | --- | --- |
| Auth `len == 0` | `0x1ef4474` | `0x9cea98` | `00 a8 1b 09` (`ldmdbeq`) | `NOP` (returns `4`) |
| Integrity `len == 0` | `0x1ef44c8` | `0x9ceaec` | `26 00 00 0a` (`beq`) | `NOP` (returns `5`) |
| Conf `len == 0` | `0x1ef4524` | `0x9ceb48` | `0f 00 00 0a` (`beq`) | `NOP` (returns `0x10`) |
| Loop `r8 == 0` | `0x1ef45d0` | `0x9cebf4` | `03 00 00 0a` (`beq`) | `NOP` (checks error) |

Resulting slot-0 parser behavior matrix:

| Declared Type | Length | Algo | Official v2.82 | Patched |
| --- | --- | --- | --- | --- |
| `0x00` (Auth) | `8` | `0x00` | Rejected (`-1`) | Rejected (status `4`) |
| `0x00` (Auth) | `8` | `1..3` | Accepted | Accepted (normal IPMI) |
| `0x00` (Auth) | `0` | Any | Stored `auth=1` | Rejected (status `4`) |
| `0x01` / `0x02` | `8` or `0` | `0..3` | **RAKP-none bypass** | **Rejected (`0x03`)** |
| `> 0x02` | Any | Any | Rejected (`0x11`) | Rejected (`0x03`) |

Full-ELF pattern scanning confirmed `0x1ef459c` is the sole RMCP+ Open Session parser in the image, with zero RMCP/RAKP code inside the kernel.

---

### 2.2 CVE-2026-65205: Cleartext Command Injection on Active Sessions

Per the [runZero advisory for CVE-2026-65205](https://www.runzero.com/advisories/hpe-ilo-ipmi-session-injection-cve-2026-65205/), even after an RMCP+ session negotiates HMAC-SHA1-96 integrity and AES-CBC-128 confidentiality, `ipmitrk_input` (`0x1ef2594` in `.bmc.elf.text`) checks the incoming packet's payload-type auth/encrypt bits (`0x40` and `0x80`). If both bits are cleared, official v2.82 branches straight to the unprotected handler without checking whether the session actually negotiated `none / none`.

#### In-Place Session Guard (1 Site, 24 Bytes)

At `0x1ef29e8` (file offset `0x9cd00c`), the session structure pointer sits in `ip` with negotiated integrity algorithm at `[ip, #1]` and confidentiality algorithm at `[ip, #2]`. Six instructions fit in place to enforce the negotiated suite:

```asm
; .bmc.elf.text @ 0x1ef29e8 (AFTER, inside ipmitrk_input)
0x1ef29e8: 01 10 dc e5   ldrb    r1, [ip, #1]    ; negotiated integrity
0x1ef29ec: 02 20 dc e5   ldrb    r2, [ip, #2]    ; negotiated conf
0x1ef29f0: 02 10 91 e1   orrs    r1, r1, r2      ; protection required?
0x1ef29f4: 04 00 a0 13   movne   r0, #4          ; reject log code
0x1ef29f8: 11 00 00 0a   beq     0x1ef2a44       ; both 0 -> allow
0x1ef29fc: 76 ff ff ea   b       0x1ef27dc       ; otherwise drop
```

On hardware, authenticated IPMI with `--proto negotiated` (`CIPHER=3`, `PROTO=integrity+conf`) works normally, while sending `--proto cleartext` on the same session drops with a UDP timeout.

---

### 2.3 CVE-2026-65204: One-Byte Signedness Overflow in Pre-Auth SSH

As documented in the [runZero advisory for CVE-2026-65204](https://www.runzero.com/advisories/hpe-ilo-preauth-overflow-ssh-cve-2026-65204/), the pre-authentication SSH transport packet processor in `.ssh.elf.text` checks the incoming packet length `r5` before copying into a fixed buffer:

```asm
; .ssh.elf.text @ 0x03921748 (file 0x14be9b4)
0x03921748: 04 00 85 e2   add     r0, r5, #4
0x0392174c: 02 0b 50 e3   cmp     r0, #0x800
0x03921750: 01 00 00 da   ble     0x0392175c     ; BUG: signed <=
0x03921754: 03 00 e0 e3   mvn     r0, #3         ; return -4
```

Any 32-bit length `r5` in `0x7ffffffc..0x7fffffff` wraps `r5 + 4` to `0x80000000..0x80000003`. Under signed `ble` (`0xda`), that negative value compares less than `0x800` and bypasses the upper bound completely before authentication.

#### Single-Byte Fix (1 Site, 1 Byte)

Changing the ARM condition code from signed `LE` (`0xd`) to unsigned `LS` (`0x9`) at `0x03921750` (file offset `0x14be9bc`) enforces `r5 <= 0x7fc` strictly:

```diff
- 0x03921750: 01 00 00 da   ble   0x0392175c
+ 0x03921750: 01 00 00 9a   bls   0x0392175c
```

---

### 2.4 CVE-2026-65207: Eight Statically Linked Copies of `json.c`

Per the [runZero advisory for CVE-2026-65207](https://www.runzero.com/advisories/hpe-ilo-truncated-json-unicode-escape-dos-cve-2026-65207/), a truncated Unicode escape inside JSON input (such as `\u12` at the end of a string) traps iLO 4's custom `json_parse_string` loop forever, wedging every HTTPS endpoint until a hardware reset.

In GreenHills Integrity, each Virtual Address Space (VAS) is built with its own statically linked copy of shared utility code. Patching only `.webserv` would leave seven other daemons vulnerable. A full-ELF signature and call-graph scan in v2.82 located all **8 live copies** of `json_parse_string`:

| Subsystem | VA | Subsystem | VA |
| --- | --- | --- | --- |
| `.svcsHost` | `0x00681b8c` | `.beacon` | `0x00d43ab0` |
| `.pwrmgr` | `0x00832b68` | `.webserv` | `0x00fd6dc8` |
| `.ribcl` | `0x008bbd58` | `.restserver` | `0x013a1210` |
| `.rckmgmt` | `0x00cc63e0` | `.json_dsp` | `0x01510c54` |

Every copy shared identical relative branch offsets (`+0x110`, `+0x134`, `+0x3d4`). Patching all **24 sites** (`8 x 3`) routes truncated `\u` escapes cleanly to the error path (`HTTP 400`) while keeping HTTPS responsive.

---

### 2.5 CVE-2026-65209: Redfish `jsoncpp` Depth Guard and the `W^X` Lesson

Per the [runZero advisory for CVE-2026-65209](https://www.runzero.com/advisories/hpe-ilo-redfish-nested-json-dos-cve-2026-65209/), Redfish requests in `.restserver.elf.text` are parsed by an embedded `jsoncpp` library where `Json::Reader::readObject` (`0x033e3ad8`) and `Json::Reader::readArray` (`0x033e3dc0`) recursively call `Json::Reader::readValue` (`0x033e329c`) with no depth cap. Sending ~1,024 nested arrays (`[[[...]]]`) overflows the parser thread stack and hangs Redfish/HTTPS.

#### Attempt 1: Why the `.data` Code Cave Failed on Hardware

Because `readObject` and `readArray` have no inline space for a depth counter, my initial patch placed a small trampoline inside zero-padded `.restserver.elf.data` with a static counter. Offline tests passed. On real hardware, the BMC booted, IPMI answered, and **every Redfish request timed out**.

That immediate failure proved an important runtime property of GreenHills Integrity on iLO 4: **`.restserver.elf.data` is mapped strictly `RW-` (`W^X` enforced)**. Branching into `.data` faulted the `restserver` task on the first JSON request. We rolled back cleanly and went back to Ghidra.

#### Attempt 2: Zero-State, `W^X`-Safe Guard Inside `.text` (3 Sites)

Re-reading `Json::Reader` in `.restserver.elf.text` turned up two clean properties:

1. **`Json::Reader` already maintains its exact 1-based depth.** Its internal `nodes_` stack stores its element count at `[r0, #0x10]`, incremented in `nodes_.push` (`0x033e20e4`) and decremented in `nodes_.pop` (`0x033e21e8`). No global variable or `.data` write is needed.
2. **Dead non-virtual code sits inside `R-X` `.restserver.elf.text`.** The free operator `Json::operator>>` at `0x033e5694` (file offset `0x129a5e8`) has **zero** `B`, `BL`, `ADR`, literal-pool, or vtable references across the entire ELF.

A 20-byte tail-branching guard fits cleanly inside `0x033e5694`:

```asm
; .restserver.elf.text @ 0x033e5694 (file 0x129a5e8, R-X)
; r0 = Json::Reader* (this)
0x033e5694: 10 10 90 e5   ldr     r1, [r0, #0x10] ; nodes_.size()
0x033e5698: 20 00 51 e3   cmp     r1, #32         ; max depth = 32
0x033e569c: fd f6 ff 9a   bls     0x033e329c      ; tail-call readValue
0x033e56a0: 00 00 a0 e3   mov     r0, #0          ; > 32 -> parse fail
0x033e56a4: 1e ff 2f e1   bx      lr
```

Then we redirect only the two recursive `bl 0x033e329c` calls in `readObject` (`0x033e3c60`) and `readArray` (`0x033e3e58`):

```diff
; readObject @ 0x033e3c60 (file 0x1298bb4)
- 8d fd ff eb   bl   0x033e329c
+ 8b 06 00 eb   bl   0x033e5694

; readArray @ 0x033e3e58 (file 0x1298dac)
- 0f fd ff eb   bl   0x033e329c
+ 0d 06 00 eb   bl   0x033e5694
```

This design is strictly `R-X` (`W^X`-safe), thread-safe (per-instance `this->nodes_.size()`), adds **zero stack frames** on the fast path via tail-branching (`bls`), and adds only **14 bytes** to the compressed ELF. On hardware, depth 10 parsed as valid JSON (`Base.0.10.PropertyUnknown`), while depths 35 and 1,024 returned prompt `HTTP 400 Base.0.10.MalformedJSON` with an immediate `GET /redfish/v1/` returning `HTTP 200`.

---

### Complete 38-Site Build Accounting

| Patch Group | Sites | Span (B) | Differing (B) |
| --- | --- | --- | --- |
| `CVE-2026-65206` (RMCP+ + zero-len) | 5 | 36 | 29 |
| `CVE-2026-65204` (SSH length) | 1 | 4 | 1 |
| `CVE-2026-65205` (IPMI cleartext) | 1 | 24 | 24 |
| `CVE-2026-65207` (JSON, 8 x 3 copies) | 24 | 96 | 24 |
| `CVE-2026-65209` (Redfish `.text`) | 3 | 28 | 25 |
| Minimal lab boot chain + `fum` | 4 | 16 | 6 |
| **Total (5-CVE Build)** | **38** | **204** | **109** |

---

## 3. Boot-Chain Bypasses and the `flash_ilo4 --direct` Bitmask Bug

To boot the lab-patched image while keeping runtime TLS, SSH host keys, Redfish/IPMI authentication, password hashing, and host secure boot completely untouched, only **4 SHA-512 comparison branches** are patched (following the minimal boot-chain pattern documented in [`ilo4_toolbox`](https://github.com/airbus-seclab/ilo4_toolbox), re-derived for v2.82):

- **Bootloader (`bootloader.bin`, `0x38bc`):** `40 00 00 1a` (`bne`) -> `00 00 a0 e1` (`NOP`). The earlier RSA-4096 decrypt at `0x3814` stays untouched because `SIGN_PARAMS` and the 512-byte signature remain intact.
- **Main and Recovery Kernels (`0x1fbb0` in `gkimg`):** `04 00 00 0a` (`beq`) -> `04 00 00 ea` (`b`).
- **Update Manager (`.fum.elf.text`, VA `0x1d85afc`, file `0x96a240`):** `1d 00 00 0a` (`beq`) -> `1d 00 00 ea` (`b`), enabling future updates and clean rollback to official `2.82` without needing physical switch access again.

### Disassembling `flash_ilo4 --direct`

Official `fum` rejects unsigned firmware over Web UI and standard in-band CHIF updates regardless of the physical `System Maintenance Switch S1`. Initial migration from official `2.82` therefore uses HPE's Linux utility `flash_ilo4 --direct` while `S1 = On` (which unlocks direct PCI SPI flash programming).

Early testing showed that feeding a slightly stripped slice (`0xfffbc0` bytes) to `flash_ilo4 --direct` left the BMC unbootable. Disassembling `flash_ilo4` (`0x0804cae2..0x0804cc55`) exposed the exact calculation:

```c
header_skip = file_size & 0x7fffff;
write_size  = file_size - header_skip;
erase_len   = (write_size <= 0xff0000) ? 0xff0000 : 0x1000000;
```

That `file_size & 0x7fffff` bitmask creates a silent cliff:

| Input Slice | `file_size` | `header_skip` | `write_size` | SPI Outcome |
| --- | --- | --- | --- | --- |
| Full `ilo4_282.*.bin` | `0x1001b16` | `0x1b16` | `0x1000000` | Writes full 16 MiB cleanly |
| Raw SPI `[0x1b16:]` | `0x1000000` | `0x0` | `0x1000000` | Writes identical 16 MiB |
| Stripped `[0x1f56:]` | `0xfffbc0` | `0x7ffbc0` | `0x800000` | **Skips 8 MiB; wipes kernels** |

Two operational lessons followed directly from this analysis:

1. **Real PTY required:** `flash_ilo4` is a statically linked 32-bit x86 ELF, so `LD_PRELOAD`/`stdbuf` cannot unbuffer its `Continue (y/N)?` prompt on a pipe, and `/dev/null` exits with code `5` without writing. Driving it through a real PTY resolved buffering cleanly.
2. **Never power off the host on a failed boot:** While the Linux host stays up with `S1 = On`, a live-PCI auto-rollback wrapper can reflash official `2.82` over PCI in ~3 minutes without touching the chassis.

With those guardrails in place (exact `0x1001b16` size and SHA-256 verification on both target and rollback images, `EVFLASHPRINT=1`, and 180-second `ipmitool mc info` boot polling), every subsequent flash and rollback programmed all `65,536` SPI pages `ok (0)` in ~3 minutes 11 seconds with zero host downtime.

---

## 4. Hardware Verification, `S1 = Off` Cold Boot, and Rollback Proof

Validation ran through a strict staged ladder on physical ProLiant Gen8 hardware using [`oobscan`](https://github.com/runZeroInc/oobscan) and dedicated JSON/Redfish checks:

1. **Official direct-flash baseline:** Rewrote official `2.82` via `--direct` and verified network settings, accounts, and Event Log continuity survived intact.
2. **Full rollback proof:** Rolled back from patched firmware to official `2.82`, confirmed all baseline `oobscan` vulnerabilities returned (`CRITICAL` RAKP-none bypass and `HIGH` SSH overflow), then re-flashed and confirmed zero findings returned.
3. **24-hour stability soak:** Continuous hourly in-band BMC/host checks (`25/25` healthy), 6-hourly 59-sensor sweeps (`5/5`, `0` critical/non-critical alerts), uninterrupted host uptime, and `0` Warning/Critical/Error entries in the persistent Event Log.
4. **Physical `S1 = Off` and AC cold boot:** After full AC power removal and returning switch `S1` to `Off`, the patched image booted cleanly, proving this iLO 4 unit enforces no masked ROM signature lock. Negative credential tests were then verified across every interface: Web UI (`HTTP 403`), Redfish (`401`/`400`), SSH (`exit 255`), and IPMI (`status=0x03` and cleartext timeout), alongside positive authenticated control checks.
5. **Final standalone 5-CVE verification:** Flashed the 38-site build and verified all five CVEs and full surface regression (`0 critical / 0 high`).

| Check | Official v2.82 | Patched 5-CVE Build |
| --- | --- | --- |
| `CVE-2026-65206` (RMCP+) | `CRITICAL` (`adminConfirmed=true`) | `0` findings; `status=0x03` |
| Legitimate IPMI (`negotiated`) | `exit 0` (`CIPHER=3`) | `exit 0` (`CIPHER=3`) |
| `CVE-2026-65205` (`cleartext`) | Accepted (`exit 0`) | Rejected (`i/o timeout`) |
| `CVE-2026-65204` (SSH) | `HIGH` overflow finding | `0` findings; SSH/CLP `2.82` ok |
| `CVE-2026-65207` (JSON `\u`) | Wedges HTTPS | Prompt `HTTP 400`; HTTPS `200` |
| `CVE-2026-65209` (Redfish) | Hangs Redfish/HTTPS | Depth 10 ok; 35 & 1024 `HTTP 400` |
| Full scan regression | `CRITICAL` + `HIGH` | `0 critical / 0 high`, `0` WCE |

---

## 5. Key Takeaways

1. **Always hunt for statically linked duplicates.** Monolithic RTOS images frequently link utility libraries independently into each address space; scanning the entire ELF caught all eight copies of `json_parse_string`.
2. **Design for `W^X` from day one.** Before allocating a `.data` code cave in an RTOS binary, check whether the class already tracks the state you need (`this->nodes_.size()`) and whether unreferenced code exists in `R-X` `.text`.
3. **Disassemble the vendor flasher before running it.** Five minutes in Ghidra on `flash_ilo4 --direct` exposed the `file_size & 0x7fffff` bitmask trap that explains why trimmed images wipe both kernels.
4. **Automate live-PCI rollback before flashing.** Keeping the host alive during direct SPI updates turns a bad experimental build into a 3-minute recovery instead of a chassis visit.
5. **Treat `S1 = Off` cold boot as the real finish line.** A BMC patch only counts once the Security Override switch is back off, full AC power has cycled, and negative authentication checks are rejected on every management interface.

---

## 6. References and Acknowledgments

- **HD Moore & runZero Research** (original vulnerability discovery and disclosure): [Lights Out: The server in your server, exposed and disclosed](https://www.runzero.com/blog/lights-out-exposed/)
- **runZero Advisories:**
  - [CVE-2026-65206: HPE iLO RMCP+ Type Confusion](https://www.runzero.com/advisories/hpe-ilo-type-confusion-cve-2026-65206/)
  - [CVE-2026-65205: HPE iLO IPMI Session Injection](https://www.runzero.com/advisories/hpe-ilo-ipmi-session-injection-cve-2026-65205/)
  - [CVE-2026-65204: HPE iLO Pre-Auth SSH Overflow](https://www.runzero.com/advisories/hpe-ilo-preauth-overflow-ssh-cve-2026-65204/)
  - [CVE-2026-65207: HPE iLO Truncated JSON Unicode Escape DoS](https://www.runzero.com/advisories/hpe-ilo-truncated-json-unicode-escape-dos-cve-2026-65207/)
  - [CVE-2026-65209: HPE iLO Redfish Nested JSON DoS](https://www.runzero.com/advisories/hpe-ilo-redfish-nested-json-dos-cve-2026-65209/)
- **Validation Tool:** [runZeroInc/oobscan](https://github.com/runZeroInc/oobscan)
- **Prior iLO 4 Firmware Research:** Airbus SecLab, [airbus-seclab/ilo4_toolbox](https://github.com/airbus-seclab/ilo4_toolbox)
- **Reverse Engineering Suite:** NSA [Ghidra](https://github.com/NationalSecurityAgency/ghidra)
