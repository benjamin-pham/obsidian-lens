// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetGitHistoryStatusForTests,
  useGitHistoryStatus,
} from "@/components/history/use-git-history-status";

describe("useGitHistoryStatus", () => {
  beforeEach(() => {
    resetGitHistoryStatusForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("initially returns { isGitRepo: false, hasCommits: false } and updates after fetch", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          isGitRepo: true,
          hasCommits: true,
          headSha: "abcdef1234567",
          branch: "main",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useGitHistoryStatus("Sổ tay"));

    expect(result.current).toEqual({ isGitRepo: false, hasCommits: false });

    await waitFor(() => {
      expect(result.current).toEqual({
        isGitRepo: true,
        hasCommits: true,
        headSha: "abcdef1234567",
        branch: "main",
      });
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/v/${encodeURIComponent("Sổ tay")}/history/status`,
      { cache: "no-store" },
    );
  });

  it("fetches once per vault and caches per vault across consumers and vault switches", async () => {
    const fetchMock = vi.fn((url: string) => {
      if (url === "/api/v/alpha/history/status") {
        return Promise.resolve(
          new Response(
            JSON.stringify({ isGitRepo: true, hasCommits: true, branch: "main" }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url === "/api/v/beta/history/status") {
        return Promise.resolve(
          new Response(
            JSON.stringify({ isGitRepo: true, hasCommits: false }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result, rerender } = renderHook(
      ({ vault }: { vault: string }) => useGitHistoryStatus(vault),
      { initialProps: { vault: "alpha" } },
    );

    await waitFor(() => {
      expect(result.current).toEqual({
        isGitRepo: true,
        hasCommits: true,
        branch: "main",
      });
    });

    // Second consumer for the same vault reuses the cache without refetching
    const second = renderHook(() => useGitHistoryStatus("alpha"));
    expect(second.result.current).toEqual({
      isGitRepo: true,
      hasCommits: true,
      branch: "main",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Switching to another vault fetches that vault independently
    rerender({ vault: "beta" });
    expect(result.current).toEqual({ isGitRepo: false, hasCommits: false });

    await waitFor(() => {
      expect(result.current).toEqual({ isGitRepo: true, hasCommits: false });
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Switching back to alpha uses cached status without another fetch
    rerender({ vault: "alpha" });
    expect(result.current).toEqual({
      isGitRepo: true,
      hasCommits: true,
      branch: "main",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("stays { isGitRepo: false, hasCommits: false } on non-200 response", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ error: "Not found" }), { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useGitHistoryStatus("missing"));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(result.current).toEqual({ isGitRepo: false, hasCommits: false });
  });

  it("stays { isGitRepo: false, hasCommits: false } on network error", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("Network failure"));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useGitHistoryStatus("offline"));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(result.current).toEqual({ isGitRepo: false, hasCommits: false });
  });
});
