import { loginUser, registerCustomer } from './auth.service.js';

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
  const result = await loginUser(req.body);

  return res.status(200).json({
    status: 'ok',
    data: result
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
