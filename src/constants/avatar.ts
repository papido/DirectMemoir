export const defaultDirectorAvatarUrl = (userId?: string | null) =>
  `https://api.dicebear.com/7.x/bottts/png?seed=${encodeURIComponent(userId || "Director")}`;
