import {useMutation, useQueryClient} from "@tanstack/react-query";
import {Activity, Archive, BarChart3, Braces, Cable, FileKey2, Gauge, LogOut, Menu, Network, ServerCog, X} from "lucide-react";
import {useState, type ReactNode} from "react";
import {NavLink} from "react-router-dom";
import {api, csrfHeader, unwrapVoid} from "../api/client";
import {authKeys} from "../features/auth/auth-boundary";
import {cn} from "../lib/utils";
import {Button} from "./ui/button";

const navigation = [
  {to: "/", label: "Operations", icon: Gauge},
  {to: "/configuration", label: "Route configuration", icon: Braces},
  {to: "/releases", label: "Publish & rollback", icon: Archive},
  {to: "/runtime", label: "Gateway health", icon: Activity},
  {to: "/stats", label: "Traffic metrics", icon: BarChart3},
  {to: "/topology", label: "Traffic topology", icon: Network, future: true},
];

const utilityNavigation = [
  {to: "/certificates", label: "Certificates", icon: FileKey2},
  {to: "/expert", label: "Envoy resources", icon: Cable},
  {to: "/system", label: "System", icon: ServerCog},
];

export function AppShell({children}: {children: ReactNode}) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const logout = useMutation({
    mutationFn: async () => unwrapVoid(await api.POST("/auth/logout", {params: {header: csrfHeader}})),
    onSuccess: () => {
      queryClient.removeQueries();
      window.location.assign("/");
    },
  });
  return <div className="min-h-screen bg-canvas text-ink lg:grid lg:grid-cols-[240px_1fr]">
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-white/15 bg-ink px-4 text-paper lg:hidden">
      <Brand compact />
      <Button variant="ghost" size="icon" aria-label={open ? "Close navigation" : "Open navigation"} onClick={() => setOpen((value) => !value)}>{open ? <X /> : <Menu />}</Button>
    </header>
    <aside className={cn("fixed inset-x-0 top-16 z-20 h-[calc(100vh-4rem)] -translate-x-full bg-ink text-paper transition-transform lg:sticky lg:top-0 lg:h-screen lg:translate-x-0", open && "translate-x-0")}>
      <div className="flex h-full flex-col">
        <div className="hidden border-b border-white/10 p-6 lg:block"><Brand /></div>
        <nav aria-label="Primary" className="flex-1 overflow-auto px-3 py-5">
          <p className="mb-2 px-3 text-[.68rem] font-semibold uppercase tracking-[.12em] text-white/35">Gateway operations</p>
          {navigation.map(({to, label, icon: Icon, future}) => <NavLink key={to} to={future ? "/" : to} end={to === "/"} onClick={() => setOpen(false)} className={({isActive}) => cn("group grid grid-cols-[22px_1fr_auto] items-center gap-3 rounded-md px-3 py-3 text-sm text-white/60 transition hover:bg-white/[.07] hover:text-white", isActive && !future && "bg-signal/[.18] text-white", future && "cursor-not-allowed opacity-40")}>
            {({isActive}) => <><Icon size={16} /><span className="font-medium">{label}</span>{future ? <span className="text-[.62rem] text-white/35">Soon</span> : <span className={cn("h-1.5 w-1.5 rounded-full bg-white/20 transition group-hover:bg-signal", isActive && "bg-signal")} />}</>}
          </NavLink>)}
          <p className="mb-2 mt-7 px-3 text-[.68rem] font-semibold uppercase tracking-[.12em] text-white/35">Platform</p>
          {utilityNavigation.map(({to, label, icon: Icon}) => <NavLink key={to} to={to} onClick={() => setOpen(false)} className={({isActive}) => cn("group flex items-center gap-3 rounded-md px-3 py-3 text-sm text-white/60 transition hover:bg-white/[.07] hover:text-white", isActive && "bg-white/[.1] text-white")}><Icon size={16} /> <span className="font-medium">{label}</span></NavLink>)}
        </nav>
        <div className="border-t border-white/15 p-5">
          <div className="mb-4 rounded-md border border-white/10 bg-white/[.04] p-3"><div className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-healthy" /><span className="text-xs font-semibold text-white">Data plane connected</span></div><p className="mt-1 pl-4 text-[.68rem] text-white/45">Management plane online</p></div>
          <Button className="w-full justify-start text-white/60 hover:text-white" variant="ghost" onClick={() => logout.mutate()} disabled={logout.isPending}><LogOut size={16} /> Sign out</Button>
        </div>
      </div>
    </aside>
    <main className="canvas-grid min-w-0 px-4 py-7 md:px-8 md:py-10 xl:px-12 xl:py-12">{children}</main>
  </div>;
}

function Brand({compact = false}: {compact?: boolean}) {
  return <div className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-md bg-signal font-semibold text-white">C</span><div><div className="text-base font-semibold leading-tight">Capstan Gateway</div>{compact ? null : <div className="mt-1 text-[.65rem] font-medium uppercase tracking-[.12em] text-white/40">Standalone control plane</div>}</div></div>;
}
