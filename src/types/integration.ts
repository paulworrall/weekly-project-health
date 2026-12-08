/**
 * The directory shared with the Reporting Hub (decision log, 8 Dec 2026): the allowed clients,
 * their workstreams and which workstream each job number is in. No project names, figures, RAG,
 * updates or log entries. The Reporting Hub uses it to match its clients and workstreams with
 * ours (its `npm run wph:match`).
 *
 * This shape is a contract: it must stay identical to the Reporting Hub's copy in
 * `src/types/wph-directory.ts`. Change both together, with a new `version`.
 */
import { z } from "zod";

const id = z.string().trim().min(1).max(200);

export const directorySchema = z
  .object({
    version: z.literal(1),
    generatedAt: z.iso.datetime({ offset: true }),
    clients: z.array(
      z
        .object({
          id,
          name: z.string().trim().min(1).max(200),
          workstreams: z.array(
            z
              .object({
                id,
                name: z.string().trim().min(1).max(200),
                reported: z.boolean(),
              })
              .strict()
          ),
          jobs: z.array(z.object({ jobNumber: id, workstreamId: id }).strict()),
        })
        .strict()
    ),
  })
  .strict();

export type Directory = z.infer<typeof directorySchema>;
