---
name: Looking Glass
summary: Self-hosted, distributed network looking glass written in Go, built for ISPs, data centers and network operators.
category: Commercial
status: active
technologies:
  - go
url: https://github.com/komyl/looking-glass
duration: 1 Month(s)
featured: true
order: 1
---
A dependency-free Go looking glass. A master node orchestrates measurement agents that run `ping`, `traceroute` and `dig`, while BGP routing data is converted from local MRT snapshots and enriched with GeoIP and AS operator information at query time.
