import { defineCollection, z } from 'astro:content';

// Blog posts (src/content/blog). The optional `slug` frontmatter field set by
// the CMS controls the final URL: /blog/<slug>/
const blogCollection = defineCollection({
  type: 'content',
  schema: z.object({
    title: z.string(),
    description: z.string(),
    pubDate: z.coerce.date(),
    updatedDate: z.coerce.date().optional(),
    tags: z.array(z.string()).optional().default([]),
    draft: z.boolean().optional().default(false),
  }),
});

// Projects (src/content/projects)
const projectsCollection = defineCollection({
  type: 'content',
  schema: z.object({
    name: z.string(),
    summary: z.string().optional().default(''),
    status: z.enum(['active', 'suspended', 'finished']),
    category: z.enum(['Commercial', 'Personal & Academic']),
    // Drop empty entries the CMS list widget sometimes leaves behind.
    technologies: z
      .array(z.string().nullable())
      .optional()
      .default([])
      .transform((list) => list.filter((t): t is string => !!t && t.trim() !== '')),
    duration: z.string().optional().default(''),
    url: z.string().url(),
    writeup: z.string().optional(),
    featured: z.boolean().optional().default(false),
    order: z.number().optional().default(100),
  }),
});

export const collections = {
  blog: blogCollection,
  projects: projectsCollection,
};