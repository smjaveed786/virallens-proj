import { createSupabaseUserClient } from "../config/supabase.js";
import type { AuthenticatedUser } from "../types/auth.js";
import { AppError } from "../utils/appError.js";

export interface UserProfile {
  id: string;
  email: string | null;
  fullName: string | null;
  avatarUrl: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ProfileService {
  getUserProfile(auth: AuthenticatedUser): Promise<UserProfile>;
  updateUserProfile(
    auth: AuthenticatedUser,
    input: { fullName: string },
  ): Promise<UserProfile>;
}

interface ProfileRow {
  id: string;
  email: string | null;
  full_name: string | null;
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
}

function mapProfileRow(row: ProfileRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    avatarUrl: row.avatar_url,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getUserProfile(
  auth: AuthenticatedUser,
): Promise<UserProfile> {
  const supabase = createSupabaseUserClient(auth.accessToken);
  const { data, error } = await supabase
    .from("profiles")
    .select("id, email, full_name, avatar_url, created_at, updated_at")
    .eq("id", auth.userId)
    .maybeSingle<ProfileRow>();

  if (error) {
    throw new AppError(
      500,
      "PROFILE_FETCH_FAILED",
      "Unable to load user profile",
      error.message,
    );
  }

  if (!data) {
    return {
      id: auth.userId,
      email: auth.email || null,
      fullName: auth.fullName,
      avatarUrl: null,
      createdAt: null,
      updatedAt: null,
    };
  }

  return mapProfileRow(data);
}

export async function updateUserProfile(
  auth: AuthenticatedUser,
  input: { fullName: string },
): Promise<UserProfile> {
  const supabase = createSupabaseUserClient(auth.accessToken);

  const { data, error } = await supabase
    .from("profiles")
    .upsert(
      {
        id: auth.userId,
        email: auth.email || null,
        full_name: input.fullName,
      },
      { onConflict: "id" },
    )
    .select("id, email, full_name, avatar_url, created_at, updated_at")
    .single<ProfileRow>();

  if (error || !data) {
    throw new AppError(
      500,
      "PROFILE_UPDATE_FAILED",
      "Unable to update user profile",
      error?.message,
    );
  }

  return mapProfileRow(data);
}

export const defaultProfileService: ProfileService = {
  getUserProfile,
  updateUserProfile,
};
