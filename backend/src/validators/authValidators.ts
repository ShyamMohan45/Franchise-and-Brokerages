import { z } from 'zod';

export const registerSchema = z.object({
  email: z.string().email('Valid email address is required'),
  password: z.string().min(8, 'Password must be at least 8 characters long'),
  fullName: z.string().min(2, 'Full name must be at least 2 characters'),
  phone: z.string().optional(),
  role: z
    .enum(['business_owner', 'investor'], {
      errorMap: () => ({
        message:
          'Public registration only allows Investor or Business Owner accounts. Privileged roles require internal provisioning.',
      }),
    })
    .default('business_owner'),
});

export const loginSchema = z.object({
  email: z.string().email('Valid email address is required'),
  password: z.string().min(1, 'Password is required'),
});

export const forgotPasswordSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.string().email('Valid email address is required')),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(1, 'Reset token is required'),
  newPassword: z.string().min(16, 'Password must be at least 16 characters long'),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters long'),
});

export const updateProfileSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(100).optional(),
    phone: z.string().trim().max(25, 'Phone number is too long').optional(),
  })
  .strict();

export const resendVerificationSchema = z.object({
  returnTo: z.string().trim().max(300).optional(),
});
