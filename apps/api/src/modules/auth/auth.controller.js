import { AppError } from '../../utils/AppError.js';
import { clearRefreshCookie, REFRESH_COOKIE_NAME, setRefreshCookie } from './auth.cookies.js';
import { loginUser, logoutSession, refreshSession, registerCustomer } from './auth.service.js';

export async function register(req, res) {
  const user = await registerCustomer(req.body);

  return res.status(201).json({
    status: 'ok',
    data: {
      user
    }
  });
}

export async function login(req, res) {
  const { refreshToken, refreshMaxAgeMs, ...publicData } = await loginUser(req.body);

  setRefreshCookie(res, refreshToken, refreshMaxAgeMs);

  return res.status(200).json({
    status: 'ok',
    data: publicData
  });
}

export async function refresh(req, res) {
  try {
    const result = await refreshSession(req.cookies?.[REFRESH_COOKIE_NAME]);

    setRefreshCookie(res, result.refreshToken, result.refreshMaxAgeMs);

    return res.status(200).json({
      status: 'ok',
      data: result.payload
    });
  } catch (error) {
    if (error instanceof AppError && error.statusCode === 401) {
      clearRefreshCookie(res);
    }
    throw error;
  }
}

export async function logout(req, res) {
  await logoutSession(req.cookies?.[REFRESH_COOKIE_NAME]);
  clearRefreshCookie(res);

  return res.status(200).json({
    status: 'ok',
    data: {
      message: 'Logged out'
    }
  });
}

export function me(req, res) {
  return res.status(200).json({
    status: 'ok',
    data: {
      user: req.user.toJSON()
    }
  });
}
