import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD로 적고 따옴표로 감싸 주세요.');

const posts = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/posts' }),
  schema: z.object({
    title: z.string().max(60),
    description: z.string().min(40).max(160),
    published: day,
    updated: day.optional(),
    sources: z.array(z.object({ title: z.string(), url: z.url(), checked: day })).min(1),
  }),
});

export const collections = { posts };
