import serverless from 'serverless-http';
import app from '../../server/src/server';

const handlerFn = serverless(app, {
  binary: [
    'multipart/form-data',
    'image/*',
    'application/pdf',
    'application/octet-stream',
    'application/vnd.*',
  ],
});

export const handler = async (event: any, context: any) => {
  // Normalize path when redirected through /.netlify/functions/api/...
  if (typeof event.path === 'string' && event.path.startsWith('/.netlify/functions/api')) {
    event.path = event.path.slice('/.netlify/functions/api'.length) || '/';
  }
  return handlerFn(event, context);
};
