import React, { createContext, useContext } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/api/client";
import { queryKeys } from "@/api/queries";
import type { BootstrapState, Session } from "@/api/types";

interface AuthContextValue {
  bootstrap: BootstrapState | undefined;
  session: Session | null;
  loading: boolean;
  needsBootstrap: boolean;
  setSession: (session: Session | null) => void;
  refreshAuth: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();

  const bootstrapQuery = useQuery({
    queryKey: queryKeys.authBootstrap,
    queryFn: api.getAuthBootstrap,
    retry: false,
    staleTime: 30000,
  });

  const needsBootstrap = bootstrapQuery.data?.required === true;

  const sessionQuery = useQuery({
    queryKey: queryKeys.authSession,
    queryFn: async () => {
      try {
        return await api.getAuthSession();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          return null;
        }
        throw err;
      }
    },
    enabled: !bootstrapQuery.isLoading && !needsBootstrap,
    retry: false,
  });

  const loading = bootstrapQuery.isLoading || (!needsBootstrap && sessionQuery.isLoading);

  const setSession = (session: Session | null) => {
    queryClient.setQueryData(queryKeys.authSession, session);
    if (session) {
      queryClient.setQueryData(queryKeys.authBootstrap, { required: false, expiresAt: null });
    }
  };

  const refreshAuth = async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.authBootstrap });
    await queryClient.invalidateQueries({ queryKey: queryKeys.authSession });
  };

  const logout = async () => {
    try {
      await api.logout();
    } finally {
      queryClient.clear();
      queryClient.setQueryData(queryKeys.authSession, null);
      queryClient.setQueryData(queryKeys.authBootstrap, { required: false, expiresAt: null });
    }
  };

  return (
    <AuthContext.Provider
      value={{
        bootstrap: bootstrapQuery.data,
        session: sessionQuery.data ?? null,
        loading,
        needsBootstrap,
        setSession,
        refreshAuth,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
