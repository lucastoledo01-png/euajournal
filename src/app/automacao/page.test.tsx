import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import AutomationPage from "./page";

describe("Automation structure", () => {
  it("documenta a esteira de conteúdo autônoma", () => {
    render(<AutomationPage />);

    expect(screen.getByRole("heading", { level: 1, name: /esteira autônoma/i })).toBeInTheDocument();
    expect(screen.getByText(/hacker news/i)).toBeInTheDocument();
    expect(screen.getByText(/rss de blogs/i)).toBeInTheDocument();
    expect(screen.getByText(/arxiv/i)).toBeInTheDocument();
    expect(screen.getByText(/youtube/i)).toBeInTheDocument();
    expect(screen.getAllByText(/instagram/i).length).toBeGreaterThanOrEqual(2);
  });
});
