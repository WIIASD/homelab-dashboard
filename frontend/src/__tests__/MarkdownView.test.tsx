import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarkdownView } from "../components/MarkdownView";

describe("MarkdownView", () => {
  it("renders fallback text when content is empty or whitespace", () => {
    const { rerender } = render(<MarkdownView content="" />);
    expect(screen.getByText("No description provided.")).toBeInTheDocument();

    rerender(<MarkdownView content={"   \n\t  "} />);
    expect(screen.getByText("No description provided.")).toBeInTheDocument();
  });

  it("renders H1 through H6 as semantic heading elements", () => {
    const md = [
      "# Heading 1",
      "## Heading 2",
      "### Heading 3",
      "#### Heading 4",
      "##### Heading 5",
      "###### Heading 6",
    ].join("\n\n");

    render(<MarkdownView content={md} />);

    for (let level = 1; level <= 6; level += 1) {
      expect(screen.getByRole("heading", { level, name: `Heading ${level}` })).toBeInTheDocument();
    }
    expect(screen.queryByText(/#### Heading 4/)).not.toBeInTheDocument();
  });

  it("renders GFM tables with alignment and nested inline formatting", () => {
    const md = [
      "| Option | Tier | Cost |",
      "| :--- | :---: | ---: |",
      "| **Node `alpha`** | *primary* | $10 |",
      "| Node `beta` | ~~legacy~~ | $25 |",
    ].join("\n");

    render(<MarkdownView content={md} />);

    const table = screen.getByRole("table");
    expect(table).toBeInTheDocument();
    expect(table.querySelector("thead")).not.toBeNull();
    expect(table.querySelector("tbody")).not.toBeNull();

    const headers = within(table).getAllByRole("columnheader");
    expect(headers).toHaveLength(3);
    expect(headers[0]).toHaveStyle({ textAlign: "left" });
    expect(headers[1]).toHaveStyle({ textAlign: "center" });
    expect(headers[2]).toHaveStyle({ textAlign: "right" });

    const cells = within(table).getAllByRole("cell");
    expect(cells).toHaveLength(6);
    expect(cells[0].querySelector("strong code")?.textContent).toBe("alpha");
    expect(cells[1].querySelector("em")?.textContent).toBe("primary");
    expect(cells[4].querySelector("del")?.textContent).toBe("legacy");
  });

  it("renders nested ordered and unordered lists cleanly", () => {
    const md = [
      "1. First option",
      "   - Hardware note",
      "   - Second note",
      "     - Deeper detail",
      "2. Second option",
    ].join("\n");

    const { container } = render(<MarkdownView content={md} />);

    const orderedLists = container.querySelectorAll("ol");
    expect(orderedLists).toHaveLength(1);
    expect(orderedLists[0].querySelectorAll(":scope > li")).toHaveLength(2);

    const nestedUl = orderedLists[0].querySelector(":scope > li > ul");
    expect(nestedUl).not.toBeNull();
    expect(nestedUl?.querySelectorAll(":scope > li")).toHaveLength(2);

    const deeperUl = nestedUl?.querySelector(":scope > li > ul");
    expect(deeperUl).not.toBeNull();
    expect(deeperUl?.textContent).toContain("Deeper detail");
  });

  it("renders GFM task lists with accessible check icons and clean text", () => {
    const md = ["- [ ] Pending task", "- [x] Finished task"].join("\n");

    render(<MarkdownView content={md} />);

    expect(screen.getByLabelText("Incomplete task")).toBeInTheDocument();
    expect(screen.getByLabelText("Completed task")).toBeInTheDocument();
    expect(screen.getByText("Pending task")).toBeInTheDocument();
    expect(screen.getByText("Finished task")).toBeInTheDocument();
  });

  it("renders inline formatting, links, autolinks, blockquotes, hr, and code blocks", () => {
    const md = [
      "Use **bold `code` text**, *italic*, and ~~old~~.",
      "",
      "Visit [Docs](https://example.com/docs) or https://example.org/status.",
      "",
      "> Quoted note",
      "",
      "---",
      "",
      "```ts",
      "const ok = true;",
      "```",
      "",
      "```",
      "plain block",
      "```",
    ].join("\n");

    const { container } = render(<MarkdownView content={md} />);

    expect(container.querySelector("strong code")?.textContent).toBe("code");
    expect(container.querySelector("em")?.textContent).toBe("italic");
    expect(container.querySelector("del")?.textContent).toBe("old");

    const docsLink = screen.getByRole("link", { name: "Docs" });
    expect(docsLink).toHaveAttribute("href", "https://example.com/docs");
    expect(docsLink).toHaveAttribute("target", "_blank");
    expect(docsLink).toHaveAttribute("rel", "noreferrer");

    const autoLink = screen.getByRole("link", { name: "https://example.org/status" });
    expect(autoLink).toHaveAttribute("href", "https://example.org/status");

    expect(container.querySelector("blockquote")).toHaveTextContent("Quoted note");
    expect(container.querySelector("hr")).not.toBeNull();

    const pres = container.querySelectorAll("pre");
    expect(pres).toHaveLength(2);
    expect(pres[0]).toHaveTextContent("const ok = true;");
    expect(pres[1]).toHaveTextContent("plain block");
  });

  it("neutralizes raw script tags and unsafe link protocols", () => {
    const md = 'Hello <script>alert(1)</script> [click](javascript:alert(1))';
    const { container } = render(<MarkdownView content={md} />);

    expect(container.querySelector("script")).toBeNull();
    const link = screen.queryByRole("link", { name: "click" });
    if (link) {
      expect(link.getAttribute("href") ?? "").not.toMatch(/^javascript:/i);
    }
  });
});
