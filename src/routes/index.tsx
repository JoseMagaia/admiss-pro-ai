import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, CalendarCheck, CheckCircle2, HandCoins, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DEFAULT_BRAND } from "@/lib/useBranding";

const TITLE = "FLIQ — Agendamentos, Cobranças e Vendas no WhatsApp";
const DESCRIPTION =
  "A FLIQ põe agentes de IA a trabalhar no seu WhatsApp para marcar reuniões, acompanhar cobranças e fechar vendas, com a sua equipa a entrar só quando faz diferença.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "https://agents.linkmoore.com/" },
      { property: "og:locale", content: "pt_PT" },
      { name: "twitter:card", content: "summary" },
      { name: "twitter:title", content: TITLE },
      { name: "twitter:description", content: DESCRIPTION },
    ],
    links: [{ rel: "canonical", href: "https://agents.linkmoore.com/" }],
  }),
  component: Landing,
});

const outcomes = [
  {
    id: "agendamentos",
    icon: CalendarCheck,
    title: "Agendamentos",
    promise: "Agenda cheia, sem troca de mensagens.",
    desc: "O agente propõe horários livres, confirma a marcação na própria conversa e envia o link da reunião. A sua equipa só aparece à hora marcada.",
    points: [
      "Marcação confirmada no chat, sem links para preencher",
      "Lembretes antes da reunião para reduzir faltas",
      "Reagendamentos e cancelamentos acompanhados até nova data",
    ],
  },
  {
    id: "cobrancas",
    icon: HandCoins,
    title: "Cobranças",
    promise: "Pagamentos em dia, sem conversas desconfortáveis.",
    desc: "Cada valor em aberto recebe lembretes no momento certo e um seguimento consistente, até ficar regularizado ou passar para a pessoa certa da equipa.",
    points: [
      "Lembretes automáticos antes e depois do vencimento",
      "Seguimento por etapas, com o tom da sua marca",
      "Casos sensíveis entregues à equipa com todo o histórico",
    ],
  },
  {
    id: "vendas",
    icon: TrendingUp,
    title: "Vendas",
    promise: "Mais negócios fechados com os mesmos contactos.",
    desc: "Todos os contactos recebem resposta imediata, são qualificados e avançam no funil. Quem ficou parado é reativado antes de arrefecer.",
    points: [
      "Resposta em segundos, a qualquer hora",
      "Qualificação e próximos passos registados automaticamente",
      "Reativação de contactos parados com campanhas e sequências",
    ],
  },
] as const;

const steps = [
  { title: "O cliente escreve", desc: "No WhatsApp que já usa hoje." },
  { title: "O agente conduz", desc: "Responde, qualifica e propõe o próximo passo." },
  { title: "O resultado acontece", desc: "Reunião marcada, cobrança acompanhada, venda a avançar." },
  { title: "A equipa decide", desc: "Recebe o caso pronto, com o histórico completo." },
];

function HeroPanel() {
  return (
    <div className="relative mx-auto w-full max-w-md" aria-hidden="true">
      <div className="absolute -inset-6 rounded-[2rem] bg-accent/20 blur-3xl" />
      <div className="relative space-y-3 rounded-3xl border border-primary-foreground/15 bg-primary-foreground/10 p-5 shadow-elevated backdrop-blur">
        <div className="max-w-[80%] rounded-2xl rounded-bl-sm bg-card px-4 py-2.5 text-sm text-card-foreground shadow-card">
          Olá! Gostava de marcar uma conversa esta semana.
        </div>
        <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-gradient-accent px-4 py-2.5 text-sm font-medium text-accent-foreground shadow-card">
          Claro! Tenho quinta às 10:00 ou sexta às 15:30. Qual prefere?
        </div>
        <div className="max-w-[60%] rounded-2xl rounded-bl-sm bg-card px-4 py-2.5 text-sm text-card-foreground shadow-card">
          Quinta às 10:00.
        </div>
        <div className="grid gap-2 pt-2">
          {[
            { icon: CalendarCheck, label: "Agendamento confirmado", meta: "Quinta, 10:00 · link enviado" },
            { icon: HandCoins, label: "Cobrança acompanhada", meta: "Lembrete enviado · aguarda pagamento" },
            { icon: TrendingUp, label: "Venda a avançar", meta: "Proposta aceite · equipa notificada" },
          ].map((r) => (
            <div key={r.label} className="flex items-center gap-3 rounded-xl bg-card/95 px-3 py-2.5 text-card-foreground shadow-card">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <r.icon className="h-4.5 w-4.5" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold">{r.label}</span>
                <span className="block truncate text-xs text-muted-foreground">{r.meta}</span>
              </span>
              <CheckCircle2 className="ml-auto h-4 w-4 shrink-0 text-success" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Landing() {
  return (
    <div className="min-h-screen bg-background" lang="pt">
      <header className="absolute top-0 z-20 w-full">
        <nav className="mx-auto flex max-w-7xl items-center justify-between px-6 py-5">
          <Link to="/" aria-label="FLIQ — início">
            <img src={DEFAULT_BRAND.logoDark} alt="FLIQ" className="h-14 w-auto max-w-[180px] object-contain" />
          </Link>
          <div className="flex items-center gap-2">
            <Button asChild variant="ghost" size="sm" className="text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground">
              <Link to="/features">Funcionalidades</Link>
            </Button>
            <Button asChild variant="secondary" size="sm">
              <Link to="/auth">
                Entrar <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </Button>
          </div>
        </nav>
      </header>

      <section className="relative overflow-hidden bg-gradient-hero">
        <div className="mx-auto grid max-w-7xl items-center gap-12 px-6 pb-20 pt-32 lg:grid-cols-[1.1fr_0.9fr] lg:pb-28 lg:pt-40">
          <div className="text-primary-foreground">
            <span className="inline-flex items-center gap-2 rounded-full bg-primary-foreground/10 px-4 py-1.5 text-sm font-medium backdrop-blur">
              <span className="h-2 w-2 rounded-full bg-accent" />
              Agentes de IA no seu WhatsApp
            </span>
            <h1 className="mt-6 text-4xl font-extrabold leading-[1.05] sm:text-5xl lg:text-6xl">
              Mais <span className="text-gradient">agendamentos</span>, cobranças em dia e vendas fechadas.
            </h1>
            <p className="mt-6 max-w-xl text-lg text-primary-foreground/80">
              A FLIQ não lhe entrega mais uma ferramenta: entrega resultados. Os nossos agentes conversam com os
              seus clientes, marcam reuniões, acompanham pagamentos e fazem avançar cada oportunidade, sem ninguém
              ficar sem resposta.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button asChild size="lg" className="bg-gradient-accent text-accent-foreground hover:opacity-90">
                <Link to="/auth">
                  Entrar na plataforma <ArrowRight className="ml-1 h-4 w-4" />
                </Link>
              </Button>
              <Button asChild size="lg" variant="outline" className="border-primary-foreground/30 bg-transparent text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground">
                <a href="#resultados">Ver os resultados</a>
              </Button>
            </div>
            <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-primary-foreground/75">
              {["Atendimento 24/7", "Marcação direta no chat", "A sua equipa assume quando quiser"].map((t) => (
                <li key={t} className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-accent" /> {t}
                </li>
              ))}
            </ul>
          </div>
          <HeroPanel />
        </div>
      </section>

      <section id="resultados" className="mx-auto max-w-7xl scroll-mt-8 px-6 py-20">
        <div className="max-w-2xl">
          <p className="text-sm font-semibold uppercase tracking-widest text-primary">Os resultados que entregamos</p>
          <h2 className="mt-3 text-3xl font-bold sm:text-4xl">Três resultados. Um só canal.</h2>
          <p className="mt-4 text-muted-foreground">
            Cada conversa no WhatsApp termina num resultado concreto para o seu negócio.
          </p>
        </div>
        <div className="mt-12 grid gap-6 lg:grid-cols-3">
          {outcomes.map((o, i) => (
            <article key={o.id} id={o.id} className="flex flex-col rounded-3xl border bg-card p-7 shadow-card">
              <div className="flex items-center justify-between">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-primary text-primary-foreground shadow-glow">
                  <o.icon className="h-6 w-6" />
                </span>
                <span className="font-display text-4xl font-extrabold text-primary/15">0{i + 1}</span>
              </div>
              <h3 className="mt-6 text-2xl font-bold">{o.title}</h3>
              <p className="mt-1 font-medium text-primary">{o.promise}</p>
              <p className="mt-3 text-sm text-muted-foreground">{o.desc}</p>
              <ul className="mt-6 space-y-2.5 border-t pt-6">
                {o.points.map((p) => (
                  <li key={p} className="flex items-start gap-2.5 text-sm">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> {p}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <section className="border-y bg-card">
        <div className="mx-auto max-w-7xl px-6 py-16">
          <h2 className="text-2xl font-bold sm:text-3xl">Como chegamos lá</h2>
          <ol className="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map((s, i) => (
              <li key={s.title}>
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 font-display text-sm font-bold text-primary">
                  {i + 1}
                </span>
                <h3 className="mt-4 text-base font-semibold">{s.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{s.desc}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="px-6 py-20">
        <div className="mx-auto max-w-5xl overflow-hidden rounded-3xl bg-gradient-hero px-8 py-14 text-center text-primary-foreground shadow-elevated sm:px-16">
          <h2 className="text-3xl font-bold sm:text-4xl">Pronto para medir resultados, não mensagens?</h2>
          <p className="mx-auto mt-3 max-w-xl text-primary-foreground/80">
            Entre na FLIQ para acompanhar agendamentos, cobranças e vendas num só lugar.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Button asChild size="lg" className="bg-gradient-accent text-accent-foreground hover:opacity-90">
              <Link to="/auth">
                Entrar <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="border-primary-foreground/30 bg-transparent text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground">
              <Link to="/features">Ver funcionalidades</Link>
            </Button>
          </div>
        </div>
      </section>

      <footer className="border-t py-8">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-6 text-sm text-muted-foreground sm:flex-row">
          <img src={DEFAULT_BRAND.logoLight} alt="FLIQ" className="h-9 w-auto object-contain dark:hidden" />
          <img src={DEFAULT_BRAND.logoDark} alt="FLIQ" className="hidden h-9 w-auto object-contain dark:block" />
          <p>Agendamentos · Cobranças · Vendas</p>
        </div>
      </footer>
    </div>
  );
}
