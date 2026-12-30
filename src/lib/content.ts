import { getCollection, type CollectionEntry } from 'astro:content';

export async function getPosts() {
  const posts = await getCollection('blog', ({ data }) => import.meta.env.DEV || !data.draft);
  return posts.sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());
}

export async function getProjects() {
  const projects = await getCollection('projects');
  return projects.sort((a, b) => a.data.order - b.data.order || a.data.name.localeCompare(b.data.name));
}

export const postUrl = (post: CollectionEntry<'blog'>) => `/blog/${post.slug}/`;

export const formatDate = (
  date: Date,
  opts: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric' },
) => date.toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });

export const formatIsoDate = (date: Date) => date.toISOString().slice(0, 10);

export const readingTime = (body: string = '') => {
  const words = body.replace(/```[\s\S]*?```/g, ' ').split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 220));
};
