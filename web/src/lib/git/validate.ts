const HEX_SHA_RE = /^[0-9a-fA-F]{7,40}$/;
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/;

/** Thrown when a Git ref or vault-relative path fails strict validation. */
export class GitValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitValidationError";
  }
}

/**
 * Validate a Git ref: accepts `"HEAD"` or a 7-40 character hex SHA (normalized
 * to lowercase). Rejects ranges, rev expressions, flags, and whitespace.
 */
export function validateRef(ref: string): string {
  if (typeof ref !== "string") {
    throw new GitValidationError("Git ref must be a string");
  }
  if (ref === "HEAD") {
    return "HEAD";
  }
  if (HEX_SHA_RE.test(ref)) {
    return ref.toLowerCase();
  }
  throw new GitValidationError("Invalid Git ref");
}

/**
 * Validate and NFC-normalize a vault-relative POSIX file path. Rejects empty
 * paths, NUL bytes, backslashes, leading slashes, Windows drive prefixes, `.`
 * or `..` traversal, empty segments, and any hidden dot-segment.
 */
export function normalizeGitPath(rawPath: string): string {
  if (typeof rawPath !== "string" || rawPath.length === 0) {
    throw new GitValidationError("File path must be a non-empty string");
  }
  if (rawPath.includes("\0")) {
    throw new GitValidationError("File path contains invalid NUL byte");
  }
  if (rawPath.includes("\\")) {
    throw new GitValidationError("File path must use forward slashes");
  }
  if (rawPath.startsWith("/") || WINDOWS_DRIVE_RE.test(rawPath)) {
    throw new GitValidationError("File path must be relative to the vault root");
  }

  const normalized = rawPath.normalize("NFC");
  const segments = normalized.split("/");
  for (const segment of segments) {
    if (segment.length === 0) {
      throw new GitValidationError("File path contains empty segment");
    }
    if (segment === "." || segment === "..") {
      throw new GitValidationError("File path must not contain traversal segments");
    }
    if (segment.startsWith(".")) {
      throw new GitValidationError("Hidden dotfiles and dot-directories are excluded");
    }
  }

  return normalized;
}

/** Return true if any `/` or `\` separated path segment starts with `.`. */
export function isHiddenGitPath(filePath: string): boolean {
  return filePath.split(/[/\\]/).some((segment) => segment.startsWith("."));
}
