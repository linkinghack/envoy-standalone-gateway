import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "./AuthContext";
import { LoginPage, SetupPage } from "./AuthPages";
import { api } from "@/api/client";

describe("Auth pages", () => {
  it("renders SetupPage when bootstrap is required and validates password length", async () => {
    vi.spyOn(api, "getAuthBootstrap").mockResolvedValue({ required: true, expiresAt: null });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <AuthProvider>
          <MemoryRouter initialEntries={["/setup"]}>
            <Routes>
              <Route path="/setup" element={<SetupPage />} />
              <Route path="/" element={<div>Dashboard</div>} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("初始化管理员账号")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/管理员密码/), "short");
    await user.type(screen.getByLabelText("确认密码"), "short");
    await user.click(screen.getByRole("button", { name: /创建管理员/ }));
    expect(screen.getByText(/初始化管理员账号/)).toBeInTheDocument();
  });

  it("renders LoginPage when bootstrap is complete and no session exists", async () => {
    vi.spyOn(api, "getAuthBootstrap").mockResolvedValue({ required: false, expiresAt: null });
    vi.spyOn(api, "getAuthSession").mockResolvedValue(null as never);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <AuthProvider>
          <MemoryRouter initialEntries={["/login"]}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("登录管理控制台")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /登录控制台/ })).toBeInTheDocument();
  });
});
