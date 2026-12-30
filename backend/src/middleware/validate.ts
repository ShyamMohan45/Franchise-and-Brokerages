import { Request, Response, NextFunction } from 'express';
import { ZodObject, ZodError } from 'zod';
import { sendError } from '../utils/response';

export function validate(schema: ZodObject) {
  return async (req: Request, res: Response, next: NextFunction): Promise<any> => {
    try {
      req.body = await schema.parseAsync(req.body);
      next();
    } catch (error: any) {
      if (error instanceof ZodError) {
        const formattedErrors = error.issues.map((err) => ({
          field: err.path.join('.'),
          message: err.message,
        }));
        const primaryMessage = error.issues[0]?.message || 'Validation error';
        return sendError(res, primaryMessage, 422, formattedErrors);
      }
      return sendError(res, 'Invalid request payload', 400);
    }
  };
}
