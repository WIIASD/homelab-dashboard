import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteProxyHost, fetchProxies, setCsrfToken } from "../api";
import { LoginScreen } from "../components/LoginScreen";

describe("Auth & CSRF", () => {
  afterEach(() => {
    setCsrfToken(null);
    vi.restoreAllMocks();
  });

  it("renders LoginScreen, shows error on failure, and calls onSuccess on login", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Invalid username or password" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            auth_enabled: true,
            authenticated: true,
            username: "admin",
            auth_method: "session",
            password_login_enabled: true,
            read_only: false,
            csrf_token: "csrf-123",
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
      );

    const onSuccess = vi.fn();
    render(<LoginScreen passwordLoginEnabled={true} onSuccess={onSuccess} />);

    fireEvent.change(screen.getByLabelText(/username/i), { target: { value: "admin" } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/invalid username or password/i);
    expect(onSuccess).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "correct" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(onSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ authenticated: true, csrf_token: "csrf-123" }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("attaches X-CSRF-Token on mutating requests and omits it on GET", async () => {
    setCsrfToken("tok-csrf-xyz");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ items: [], cached: false, configured: true, error: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 1, deleted: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    await fetchProxies();
    const getInit = fetchMock.mock.calls[0][1] as RequestInit;
    const getHeaders = new Headers(getInit.headers);
    expect(getHeaders.get("X-CSRF-Token")).toBeNull();

    await deleteProxyHost(1);
    const delInit = fetchMock.mock.calls[1][1] as RequestInit;
    const delHeaders = new Headers(delInit.headers);
    expect(delHeaders.get("X-CSRF-Token")).toBe("tok-csrf-xyz");
  });
});
