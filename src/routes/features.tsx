import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Bot, CalendarCheck, CheckCircle2, HandCoins, LayoutDashboard, MessageSquare, Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DEFAULT_BRAND } from "@/lib/useBranding";

const TITLE = "Funcionalidades — FLIQ";
const DESCRIPTION =
  "O que a FLIQ faz por trás de cada resultado: agentes de IA no WhatsApp, marcação direta no chat, lembretes e sequências, funil de vendas e passagem para a equipa.";

export const Route = createFileRoute("/features")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "https://agents.linkmoore.com/features" },
      { property: "og:locale", content: "pt_PT" },
      { name: "twitter:card", content: "summary" },
      { name: "twitter:title", content: TITLE },
      { name: "twitter:description", content: DESCRIPTION },
    ],
    links: [{ rel: "canonical", href: "https://agents.linkmoore.com/features" }],
  }),
  component: Features,
});

const features = [
  {
    icon: Bot,
    title: "Agentes de IA 24/7",
    desc: "Respondem a cada contacto em segundos, qualificam e conduzem a conversa até ao próximo passo.",
  },
  {
    icon: CalendarCheck,
    title: "Marcação direta no chat",
    desc: "O agente consulta a agenda, confirma o horário na conversa e envia o link da reunião.",
  },
  {
    icon: HandCoins,
    title: "Lembretes e cobranças",
    desc: "Mensagens aprovadas no WhatsApp para lembrar reuniões e pagamentos, no momento certo.",
  },
  {
    icon: Workflow,
    title: "Sequências automáticas",
    desc: "Fluxos de seguimento e reativação que param assim que o cliente responde.",
  },
  {
    icon: LayoutDashboard,
    title: "Funil e painel de resultados",
    desc: "Veja em que etapa está cada oportunidade e o que a equipa tem para fazer hoje.",
  },
  {
    icon: MessageSquare,
    title: "Passagem para a equipa",
    desc: "Quando é preciso uma pessoa, o caso chega com o histórico completo e uma notificação.",
  },
];

const detailed = [
  "Memória de cada contacto: o agente não repete perguntas já respondidas.",
  "Uma só reunião futura por contacto, sem marcações em duplicado.",
  "Etapas, campos e vocabulário configuráveis para cada negócio.",
  "Campanhas para muitos contactos com modelos aprovados do WhatsApp.",
  "Laboratório para testar o agente antes de falar com clientes reais.",
  "Ligação a outras ferramentas através de ações automáticas.",
];

function Features() {
  return (
    <div className="min-h-screen bg-background" lang="pt">
      <header className="absolute top-0 z-20 w-full">
        <nav className="mx-auto flex max-w-7xl items-center justify-between px-6 py-5">
          <Link to="/" className="flex items-center gap-2 text-primary-foreground">
            <img src={DEFAULT_BRAND.logoDark} alt="FLIQ" className="h-14 w-auto max-w-[180px] object-contain" />
          </Link>
          <Button asChild variant="secondary" size="sm">
            <Link to="/auth">
              Entrar <ArrowRight className="ml-1 h-4 w-4" />
            </Link>
          </Button>
        </nav>
      </header>

      <section className="bg-gradient-hero pb-16 pt-32 text-primary-foreground">
        <div className="mx-auto max-w-4xl px-6 text-center">
          <h1 className="text-4xl font-extrabold sm:text-5xl">O que está por trás de cada resultado</h1>
          <p className="mx-auto mt-5 max-w-2xl text-lg text-primary-foreground/80">
            Tudo o que a FLIQ faz para transformar conversas no WhatsApp em agendamentos, cobranças em dia e vendas.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-6 py-16">
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((f) => (
            <div
              key={f.title}
              className="group rounded-2xl border bg-card p-6 shadow-card transition-all hover:-translate-y-1 hover:shadow-elevated"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-primary text-primary-foreground shadow-glow">
                <f.icon className="h-6 w-6" />
              </span>
              <h3 className="mt-5 text-lg font-semibold">{f.title}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{f.desc}</p>
            </div>
          ))}
        </div>

        <div className="mt-16 rounded-3xl border bg-card p-8 shadow-card sm:p-12">
          <h2 className="text-2xl font-bold sm:text-3xl">E ainda</h2>
          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            {detailed.map((d) => (
              <div key={d} className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                <p className="text-sm text-foreground">{d}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-12 flex flex-wrap items-center justify-center gap-3">
          <Button asChild size="lg">
            <Link to="/auth">
              Entrar na plataforma <ArrowRight className="ml-1 h-4 w-4" />
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link to="/">
              <ArrowLeft className="mr-1 h-4 w-4" /> Voltar ao início
            </Link>
          </Button>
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
