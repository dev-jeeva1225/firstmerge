-- Phase 4d (D25): a user's public profile (/u/<login>) is opt-in. Off by default; while it is off
-- the export job writes no profile file for the user.
ALTER TABLE app_user ADD COLUMN profile_public BOOLEAN NOT NULL DEFAULT false;
