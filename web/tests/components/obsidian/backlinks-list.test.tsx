// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { VaultProvider } from "@/components/obsidian/vault-context";
import { BacklinksList } from "@/components/obsidian/backlinks-list";

describe("BacklinksList", () => {
  it("highlights matchedText inside the clean excerpt", () => {
    render(
      <VaultProvider vault="demo" vaults={[]}>
        <BacklinksList
          backlinks={[
            {
              sourceSlug: "start",
              sourceTitle: "Bắt đầu ở đây",
              excerpt: "Xem MOC Soạn tài liệu Obsidian để biết thêm.",
              matchedText: "MOC Soạn tài liệu Obsidian",
            },
          ]}
        />
      </VaultProvider>
    );

    const mark = screen.getByText("MOC Soạn tài liệu Obsidian");
    expect(mark.tagName).toBe("MARK");
  });

  it("renders excerpt cleanly when matchedText is missing or not found", () => {
    const { container } = render(
      <VaultProvider vault="demo" vaults={[]}>
        <BacklinksList
          backlinks={[
            {
              sourceSlug: "plain",
              sourceTitle: "Plain Note",
              excerpt: "Just a plain excerpt without match.",
              matchedText: "Nonexistent",
            },
          ]}
        />
      </VaultProvider>
    );

    expect(
      screen.getByText("Just a plain excerpt without match.")
    ).toBeTruthy();
    expect(container.querySelector("mark")).toBeNull();
  });
});
