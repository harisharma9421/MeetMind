import bcrypt from 'bcryptjs';
import { withTransaction } from '../config/db.js';
import * as userModel from '../models/userModel.js';
import * as workspaceModel from '../models/workspaceModel.js';
import { signToken } from '../middleware/auth.js';
import { cleanEmail, cleanPassword, cleanText } from '../utils/validators.js';
import { mapRows, toCamel } from '../utils/case.js';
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

  const { user, workspaceId } = await withTransaction(async (client) => {
    const inserted = await client.query(
      `INSERT INTO users (name, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, name, email, created_at`,
      [name, email, passwordHash],
    );
    const createdUser = inserted.rows[0];
    const wsId = await workspaceModel.ensurePersonalWorkspace(client, createdUser);
    return { user: createdUser, workspaceId: wsId };
  });

  const token = signToken(user);
  res.status(201).json({ token, user: publicUser(user), workspaceId });
}

export async function login(req, res) {
  const email = cleanEmail(req.body.email);
  const password = String(req.body.password ?? '');
  const user = await userModel.findUserByEmail(email);
  const matches = user ? await bcrypt.compare(password, user.password_hash) : false;
  if (!user || !matches) {
    throw httpError(401, 'Email or password is incorrect.');
  }
  const workspaces = await workspaceModel.listUserWorkspaces(user.id);
  const token = signToken(user);
  res.json({ token, user: publicUser(user), workspaces: mapRows(workspaces) });
}

export async function profile(req, res) {
  const user = await userModel.findUserById(req.user.id);
  if (!user) throw httpError(401, 'Sign in to continue.');
  const workspaces = await workspaceModel.listUserWorkspaces(req.user.id);
  res.json({ user: publicUser(user), workspaces: mapRows(workspaces) });
}
