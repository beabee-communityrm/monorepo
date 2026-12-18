import type { ErrorRequestHandler, Request } from 'express';
import expressWinston from 'express-winston';
import winston from 'winston';

import config from './config/config.js';
import { axiosErrorFormat, redactFormat } from './utils/log.js';

const appFormat = winston.format((info) => {
  const { app, ...rest } = info;
  return app ? { ...rest, message: `[${app}] ${rest.message}` } : info;
});

const logFormats = {
  json: winston.format.json(),
  simple: winston.format.combine(
    winston.format.colorize(),
    appFormat(),
    winston.format.simple()
  ),
} as const;

const logger = winston.createLogger({
  format: winston.format.combine(
    axiosErrorFormat(),
    redactFormat(),
    logFormats[config.logFormat]
  ),
  levels: winston.config.syslog.levels,
  defaultMeta: config.logFields,
  transports: [
    new winston.transports.Console({
      stderrLevels: ['error', 'warning', 'info', 'debug'],
    }),
  ],
});

export const log = logger;

// Leave out credentials (cookie, authorization header) and the query string,
// which can carry tokens and email addresses
const requestFilter = (req: Request, propName: string): unknown => {
  switch (propName) {
    case 'headers': {
      const { cookie, authorization, ...rest } = req.headers;
      return rest;
    }
    case 'url':
    case 'originalUrl':
      return req[propName].split('?')[0];
    case 'query':
      return undefined;
    default:
      return req[propName as keyof Request];
  }
};

export const createRequestLogger = (app: string) =>
  expressWinston.logger({
    winstonInstance: logger.child({ app }),
    msg: '{{req.method}} {{req.path}} {{res.statusCode}} {{res.responseTime}}ms',
    requestFilter,
  });

export const requestLogger = createRequestLogger('request');

export const requestErrorLogger: ErrorRequestHandler =
  expressWinston.errorLogger({
    winstonInstance: logger.child({ app: 'request-error' }),
    requestFilter,
    // Errors with a 4xx status, like body-parser's, were caused by the client
    level: (req, res, err) =>
      'status' in err && typeof err.status === 'number' && err.status < 500
        ? 'warning'
        : 'error',
  });
