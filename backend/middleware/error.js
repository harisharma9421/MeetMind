export function notFound(req, res) {
  res.status(404).json({ error: 'The requested resource was not found.' });
}

export function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    next(err);
    return;
  }

  if (err.code === 'LIMIT_FILE_SIZE') {
    const maxMb = process.env.MAX_UPLOAD_MB || 100;
    res.status(400).json({ error: `File is too large. The maximum size is ${maxMb} MB.` });
    return;
  }

  if (err.code === '23505' && String(err.constraint || '').includes('email')) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const status = err.status || 500;
  if (status >= 500) {
    console.error(err);
  }

  const message = status >= 500 && !err.expose
    ? 'Internal server error.'
    : err.message || 'Something went wrong.';

  res.status(status).json({ error: message });
}
