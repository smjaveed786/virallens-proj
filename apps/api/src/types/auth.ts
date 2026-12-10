export interface AuthenticatedUser {
  userId: string;
  email: string;
  fullName: string | null;
  role: string | null;
  accessToken: string;
}

export type TokenVerifier = (
  accessToken: string,
) => Promise<Omit<AuthenticatedUser, "accessToken">>;

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedUser;
    }
  }
}
