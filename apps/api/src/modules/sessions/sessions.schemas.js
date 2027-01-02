import { z } from 'zod';
import {
  SCAN_CLIENT_EVENT_ID_MAX_LENGTH,
  SCAN_CLIENT_EVENT_ID_PATTERN,
  SCAN_CODE_MAX_LENGTH,
  SCAN_SOURCES
} from './scanEvent.model.js';

function hasControlCharacters(value) {
  for (let index = 0; index < value.length; index += 1) {
    const charCode = value.charCodeAt(index);
    if (charCode <= 0x1f || charCode === 0x7f || (charCode >= 0x80 && charCode <= 0x9f)) {
      return true;
    }
  }
  return false;
}

export const sessionIdParamSchema = z
  .object({
    id: z.string().uuid('Invalid session id UUID')
  })
  .strict();

export const emptySessionBodySchema = z.object({}).strict().optional();

export const scanBodySchema = z
  .object({
    code: z
      .string({ error: 'Code is required' })
      .refine((value) => !hasControlCharacters(value), 'Code must not contain control characters')
      .transform((value) => value.trim())
      .pipe(
        z
          .string()
          .min(1, 'Code is required')
          .max(SCAN_CODE_MAX_LENGTH, `Code must be at most ${SCAN_CODE_MAX_LENGTH} characters`)
      ),
    source: z.enum(SCAN_SOURCES),
    client_event_id: z
      .string({ error: 'client_event_id is required' })
      .min(1, 'client_event_id is required')
      .max(
        SCAN_CLIENT_EVENT_ID_MAX_LENGTH,
        `client_event_id must be at most ${SCAN_CLIENT_EVENT_ID_MAX_LENGTH} characters`
      )
      .regex(
        SCAN_CLIENT_EVENT_ID_PATTERN,
        'client_event_id may contain only letters, digits, underscores, and hyphens'
      ),
    confirm_duplicate: z.boolean().optional().default(false)
  })
  .strict();
