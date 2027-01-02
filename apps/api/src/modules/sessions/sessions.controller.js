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
