import {KeyRound, ShieldCheck} from "lucide-react";
import {useState, type FormEvent} from "react";
import {Button} from "../../components/ui/button";
import {Field, Input} from "../../components/ui/field";
import {ManagementAPIError} from "../../api/client";

export function AuthPage({mode, onSubmit}: {mode: "bootstrap" | "login"; onSubmit: (username: string, password: string) => Promise<void>}) {
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const bootstrap = mode === "bootstrap";

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      await onSubmit(username, password);
    } catch (caught) {
      setError(caught instanceof ManagementAPIError ? caught.message : "Authentication failed. Try again.");
    } finally {
      setPending(false);
    }
  }

  return <main className="grid min-h-screen bg-canvas text-ink lg:grid-cols-[.9fr_1.1fr]">
    <section className="relative hidden overflow-hidden bg-ink p-12 text-paper lg:flex lg:flex-col lg:justify-between">
      <div className="surface-grid absolute inset-0 opacity-10" />
      <div className="relative">
        <BrandMark />
        <h1 className="mt-20 max-w-xl text-5xl font-semibold leading-[1.02] tracking-[-.035em]">Operate the edge<br /><span className="text-blue-400">with confidence.</span></h1>
        <p className="mt-6 max-w-md text-base leading-7 text-white/60">Configure routes, publish safely, and see what Envoy is actually serving from one self-hosted control plane.</p>
      </div>
      <div className="relative grid max-w-lg gap-3 sm:grid-cols-3">
        <AuthFeature title="Configure" detail="Routes and policies" />
        <AuthFeature title="Publish" detail="Validated changes" />
        <AuthFeature title="Observe" detail="Live gateway state" />
      </div>
    </section>
    <section className="canvas-grid flex min-h-screen items-center justify-center p-6 text-ink md:p-12">
      <form onSubmit={submit} className="w-full max-w-md animate-signal-in rounded-lg border border-line bg-paper p-7 shadow-panel md:p-10">
        <div className="mb-10 flex items-start justify-between gap-4">
          <div><p className="text-sm font-semibold text-signal">{bootstrap ? "First run" : "Secure session"}</p><h2 aria-label={bootstrap ? "Claim this gateway" : "Welcome back"} className="mt-2 text-3xl font-semibold">{bootstrap ? "Set up your gateway" : "Sign in to continue"}</h2></div>
          <div className="grid h-11 w-11 place-items-center rounded-md bg-ink text-paper">{bootstrap ? <ShieldCheck size={20} /> : <KeyRound size={20} />}</div>
        </div>
        <p className="mb-8 text-sm leading-6 text-muted">{bootstrap ? "Create the local administrator. This one-time window closes 30 minutes after startup." : "Use your local administrator account. Sessions stay on this gateway."}</p>
        <div className="grid gap-5">
          <Field label="Username"><Input autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required /></Field>
          <Field label={bootstrap ? "New password" : "Password"} hint={bootstrap ? "Use at least 12 characters." : undefined}><Input type="password" autoComplete={bootstrap ? "new-password" : "current-password"} minLength={bootstrap ? 12 : undefined} value={password} onChange={(event) => setPassword(event.target.value)} required /></Field>
        </div>
        {error ? <div role="alert" className="mt-5 border-l-4 border-red-700 bg-red-50 px-4 py-3 text-sm text-red-900">{error}</div> : null}
        <Button type="submit" size="lg" className="mt-7 w-full" disabled={pending}>{pending ? "Establishing session…" : bootstrap ? "Create administrator" : "Sign in"}</Button>
        <p className="mt-6 text-center text-xs text-muted">Local session · same-origin · self-hosted</p>
      </form>
    </section>
  </main>;
}

function BrandMark() { return <div className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-md bg-signal font-semibold text-white">E</span><div><p className="font-semibold">Envoy Standalone Gateway</p><p className="mt-1 text-xs text-white/45">Operations console</p></div></div>; }
function AuthFeature({title, detail}: {title: string; detail: string}) { return <div className="border border-white/10 bg-white/[.04] p-4"><p className="text-sm font-semibold">{title}</p><p className="mt-1 text-xs text-white/45">{detail}</p></div>; }
