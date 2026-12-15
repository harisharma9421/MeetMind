import bcrypt from 'bcryptjs';
import * as userModel from '../models/userModel.js';
import { signToken } from '../middleware/auth.js';
import { cleanEmail, cleanPassword, cleanText } from '../utils/validators.js';
import { toCamel } from '../utils/case.js';
import { httpError } from '../utils/httpError.js';

function publicUser(user) {
  return toCamel({
    id: user.id,
    name: user.name,
    email: user.email,
    created_at: user.created_at,
  });
}

export async function register(req, res) {
  const name = cleanText(req.body.name, { max: 120, label: 'Name' });
  const email = cleanEmail(req.body.email);
  const password = cleanPassword(req.body.password);
  const passwordHash = await bcrypt.hash(password, 10);
  const user = await userModel.createUser({ name, email, passwordHash });
  const token = signToken(user);
  res.status(201).json({ token, user: publicUser(user) });
}

export async function login(req, res) {
  const email = cleanEmail(req.body.email);
  const password = String(req.body.password ?? '');
  const user = await userModel.findUserByEmail(email);
  const matches = user ? await bcrypt.compare(password, user.password_hash) : false;
  if (!user || !matches) {
    throw httpError(401, 'Email or password is incorrect.');
  }
  const token = signToken(user);
  res.json({ token, user: publicUser(user) });
}

export async function profile(req, res) {
  const user = await userModel.findUserById(req.user.id);
  if (!user) throw httpError(401, 'Sign in to continue.');
  res.json({ user: publicUser(user) });
}
