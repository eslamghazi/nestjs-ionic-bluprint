import { z } from 'zod';

export const signInSchema = z.object({
  email: z.string().email().toLowerCase(),
  password: z.string().min(8).max(200),
  /** Authenticator code (or a recovery code); needed only for accounts with two-factor on. */
  code: z.string().trim().min(6).max(20).optional(),
});
export type SignInDto = z.infer<typeof signInSchema>;

export const refreshSchema = z.object({
  refreshToken: z.string().min(1),
});
export type RefreshDto = z.infer<typeof refreshSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(12).max(200),
});
export type ChangePasswordDto = z.infer<typeof changePasswordSchema>;

export const forgotPasswordSchema = z.object({ email: z.string().email().toLowerCase() });
export type ForgotPasswordDto = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  newPassword: z.string().min(12).max(200),
});
export type ResetPasswordDto = z.infer<typeof resetPasswordSchema>;

/** Response of sign-in and refresh; documented so the generated client is typed. */
export const tokenPairSchema = z.object({
  accessToken: z.string(),
  expiresIn: z.number(),
  refreshToken: z.string(),
});
export type TokenPairDto = z.infer<typeof tokenPairSchema>;
