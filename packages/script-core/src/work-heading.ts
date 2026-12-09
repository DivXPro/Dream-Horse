import { z } from 'zod'

/** A public, user-facing objective for the following chat activity. */
export const WORK_HEADING_TOOL = 'describe_work'
export const workHeadingSchema = z.object({ title: z.string().trim().min(1).max(80).regex(/^[^\r\n]+$/) })
