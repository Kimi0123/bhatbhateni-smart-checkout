import { scanSessionItem } from './scan.service.js';
import { cancelSession, getCurrentSession, startOrResumeSession } from './sessions.service.js';

export async function startOrResumeSessionHandler(req, res) {
  const { created, session } = await startOrResumeSession(req.user.id);

  return res.status(created ? 201 : 200).json({
    status: 'ok',
    data: {
      session
    }
  });
}

export async function getCurrentSessionHandler(req, res) {
  const session = await getCurrentSession(req.user.id);

  return res.status(200).json({
    status: 'ok',
    data: {
      session
    }
  });
}

export async function cancelSessionHandler(req, res) {
  const session = await cancelSession(req.validatedParams.id, req.user.id);

  return res.status(200).json({
    status: 'ok',
    data: {
      session
    }
  });
}

export async function scanSessionItemHandler(req, res) {
  const result = await scanSessionItem({
    sessionId: req.validatedParams.id,
    userId: req.user.id,
    code: req.body.code,
    source: req.body.source,
    clientEventId: req.body.client_event_id,
    confirmDuplicate: req.body.confirm_duplicate
  });

  return res.status(200).json({
    status: 'ok',
    data: result
  });
}
