export interface GitRepoStatus {
  isGitRepo: boolean;
  hasCommits: boolean;
  headSha?: string;
  branch?: string;
}

export interface GitCommitSummary {
  sha: string;
  shortSha: string;
  parentShas: string[];
  subject: string;
  authorName: string;
  authorDate: string;
  filePathAtCommit?: string;
}

export interface GitCommitDetail extends GitCommitSummary {
  body: string;
}

export type GitFileStatus = "A" | "M" | "D" | "R" | "C";

export interface GitChangedFile {
  path: string;
  oldPath?: string;
  status: GitFileStatus;
  additions: number | null;
  deletions: number | null;
  isBinary: boolean;
}

export interface DiffLine {
  type: "context" | "add" | "del";
  oldLineNumber: number | null;
  newLineNumber: number | null;
  content: string;
}

export interface DiffHunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface GitFileDiff {
  fromSha: string;
  toSha: string;
  filePath: string;
  oldFilePath?: string;
  isBinary: boolean;
  tooLarge: boolean;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
}

export type GitFileSnapshot =
  | { kind: "text"; sha: string; filePath: string; content: string; sizeBytes: number }
  | { kind: "binary"; sha: string; filePath: string; sizeBytes: number }
  | { kind: "too-large"; sha: string; filePath: string; sizeBytes: number };

export type GitSnapshotApiResponse =
  | {
      kind: "markdown";
      sha: string;
      filePath: string;
      frontmatter: Record<string, unknown>;
      html: string;
      sizeBytes: number;
    }
  | { kind: "text"; sha: string; filePath: string; content: string; sizeBytes: number }
  | { kind: "binary" | "too-large"; sha: string; filePath: string; sizeBytes: number };
