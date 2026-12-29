// Industry blueprints: seed configuration that is cloned into a Space's own tables.
// They are data, not code branches — after cloning, the Space edits its own copy.
import type { Labels, SpaceRules, StageType } from "./config";
import type { Locale, Terms } from "./i18n";

export interface BlueprintStage {
  label: string; labels: Labels; keys: string[]; type: StageType; slaHours: number | null; funnelStep: string | null;
}
export interface BlueprintField {
  code: string; labels: Labels; type: string; group: string; groupLabels: Labels;
  taxonomy?: string; sourceColumn?: string; required?: boolean; showInList?: boolean; showInCard?: boolean; reportable?: boolean;
}
export interface BlueprintTax { taxonomy: string; code: string; labels: Labels; meta?: Record<string, unknown> }
export interface Blueprint {
  code: string;
  name: Labels;
  locale: Locale;
  timezone: string;
  currency: string;
  terminology: Record<string, Terms>;
  rules: SpaceRules;
  pipelineName: string;
  stages: BlueprintStage[];
  fields: BlueprintField[];
  taxonomies: BlueprintTax[];
}

const L = (en: string, pt: string, es: string): Labels => ({ en, pt, es });

/** Picklists every blueprint starts with. */
const COMMON_TAX: BlueprintTax[] = [
  { taxonomy: "call_disposition", code: "answered", labels: L("Answered", "Atendeu", "Contestó"), meta: { contact: true } },
  { taxonomy: "call_disposition", code: "no_answer", labels: L("No answer", "Não atendeu", "No contestó") },
  { taxonomy: "call_disposition", code: "busy", labels: L("Busy", "Ocupado", "Ocupado") },
  { taxonomy: "call_disposition", code: "voicemail", labels: L("Voicemail", "Caixa de correio", "Buzón de voz") },
  { taxonomy: "call_disposition", code: "follow_up_needed", labels: L("Follow-up needed", "Precisa de seguimento", "Necesita seguimiento"), meta: { contact: true } },
  { taxonomy: "call_disposition", code: "wrong_number", labels: L("Wrong number", "Número errado", "Número equivocado") },
  { taxonomy: "call_disposition", code: "not_interested", labels: L("Not interested", "Sem interesse", "No interesado"), meta: { contact: true } },
  { taxonomy: "readiness", code: "high", labels: L("High", "Alta", "Alta") },
  { taxonomy: "readiness", code: "medium", labels: L("Medium", "Média", "Media") },
  { taxonomy: "readiness", code: "low", labels: L("Low", "Baixa", "Baja") },
  { taxonomy: "loss_reason", code: "no_budget", labels: L("No budget", "Sem orçamento", "Sin presupuesto") },
  { taxonomy: "loss_reason", code: "no_response", labels: L("Stopped responding", "Deixou de responder", "Dejó de responder") },
  { taxonomy: "loss_reason", code: "chose_other", labels: L("Chose another option", "Escolheu outra opção", "Eligió otra opción") },
  { taxonomy: "loss_reason", code: "not_a_fit", labels: L("Not a fit", "Não se enquadra", "No encaja") },
];

export const EDUCATION: Blueprint = {
  code: "education",
  name: L("Education / Admissions", "Educação / Admissões", "Educación / Admisiones"),
  locale: "pt",
  timezone: "Africa/Maputo",
  currency: "MZN",
  terminology: {
    en: { record: "applicant", records: "applicants", appointment: "consultation", appointments: "consultations", offer: "program", offers: "programs", specialist: "admissions specialist" },
    pt: { record: "candidato", records: "candidatos", appointment: "consulta", appointments: "consultas", offer: "programa", offers: "programas", specialist: "especialista de admissões" },
    es: { record: "candidato", records: "candidatos", appointment: "consulta", appointments: "consultas", offer: "programa", offers: "programas", specialist: "especialista de admisiones" },
  },
  rules: {
    requireOutcomeBeforeStageExit: false,
    staleDays: 7,
    outcomeFields: ["obstacle", "readiness", "decision_maker", "next_step"],
    taxonomyLabels: {
      decision_maker: L("Parent/guardian involvement", "Envolvimento do encarregado", "Participación del tutor"),
    },
  },
  pipelineName: "Admissions Pipeline",
  stages: [
    { label: "New Lead", labels: L("New Lead", "Novo lead", "Nuevo lead"), keys: ["NEW_LEAD", "NAME_CAPTURED"], type: "open", slaHours: 24, funnelStep: "created" },
    { label: "Qualification", labels: L("Qualification", "Qualificação", "Cualificación"), keys: ["STRUCTURAL_CONFIRMATION", "COURSE_IDENTIFIED", "DESTINATION_IDENTIFIED", "ACADEMIC_PROFILE_VERIFIED", "DOCUMENT_REQUESTED", "FINANCIAL_ALIGNMENT", "PARENT_CONTACT_RECEIVED"], type: "open", slaHours: 72, funnelStep: "engaged" },
    { label: "Qualified", labels: L("Qualified", "Qualificado", "Cualificado"), keys: ["QUALIFIED"], type: "open", slaHours: 24, funnelStep: "qualified" },
    { label: "Booking Pending", labels: L("Booking Pending", "Marcação pendente", "Reserva pendiente"), keys: ["BOOKING_REQUEST_CREATED"], type: "open", slaHours: 24, funnelStep: "appointment_pending" },
    { label: "Meeting Scheduled", labels: L("Meeting Scheduled", "Consulta marcada", "Consulta reservada"), keys: ["BOOKING_CONFIRMATION_CALL", "SPECIALIST_CONSULTATION"], type: "open", slaHours: null, funnelStep: "appointment_scheduled" },
    { label: "Payment Pending", labels: L("Payment Pending", "Pagamento pendente", "Pago pendiente"), keys: ["PAYMENT_ACTIVATION"], type: "open", slaHours: 72, funnelStep: "payment_pending" },
    { label: "Onboarding", labels: L("Onboarding", "Integração", "Incorporación"), keys: ["ONBOARDING"], type: "won", slaHours: null, funnelStep: "won" },
    { label: "Disqualified", labels: L("Disqualified", "Desqualificado", "Descalificado"), keys: ["DISQUALIFIED"], type: "lost", slaHours: null, funnelStep: null },
  ],
  fields: [
    { code: "course", labels: L("Course", "Curso", "Curso"), type: "text", group: "interest", groupLabels: L("Interest", "Interesse", "Interés"), sourceColumn: "course_interest", required: true, showInList: true, showInCard: true, reportable: true },
    { code: "destination", labels: L("Destination", "Destino", "Destino"), type: "text", group: "interest", groupLabels: L("Interest", "Interesse", "Interés"), sourceColumn: "country_interest", required: true, showInList: true, showInCard: true, reportable: true },
    { code: "contact_type", labels: L("Contact is", "Contacto é", "El contacto es"), type: "picklist", group: "profile", groupLabels: L("Profile", "Perfil", "Perfil"), taxonomy: "contact_type", sourceColumn: "student_or_parent", reportable: true },
    { code: "academic_status", labels: L("Academic status", "Situação académica", "Situación académica"), type: "text", group: "profile", groupLabels: L("Profile", "Perfil", "Perfil"), sourceColumn: "academic_status" },
    { code: "passport_status", labels: L("Passport", "Passaporte", "Pasaporte"), type: "text", group: "profile", groupLabels: L("Profile", "Perfil", "Perfil"), sourceColumn: "passport_status" },
    { code: "documents_received", labels: L("Documents received", "Documentos recebidos", "Documentos recibidos"), type: "boolean", group: "profile", groupLabels: L("Profile", "Perfil", "Perfil"), sourceColumn: "document_received" },
    { code: "parent_phone", labels: L("Parent/guardian phone", "Telefone do encarregado", "Teléfono del tutor"), type: "phone", group: "family", groupLabels: L("Family & finance", "Família e finanças", "Familia y finanzas"), sourceColumn: "parent_phone", showInList: true },
    { code: "parent_confirmation", labels: L("Parent/guardian confirmation", "Confirmação do encarregado", "Confirmación del tutor"), type: "text", group: "family", groupLabels: L("Family & finance", "Família e finanças", "Familia y finanzas"), sourceColumn: "parent_confirmation" },
    { code: "financial_status", labels: L("Financial status", "Situação financeira", "Situación financiera"), type: "text", group: "family", groupLabels: L("Family & finance", "Família e finanças", "Familia y finanzas"), sourceColumn: "financial_alignment", showInList: true },
  ],
  taxonomies: [
    ...COMMON_TAX,
    { taxonomy: "contact_type", code: "student", labels: L("Student", "Estudante", "Estudiante") },
    { taxonomy: "contact_type", code: "parent", labels: L("Parent/guardian", "Encarregado de educação", "Tutor") },
    { taxonomy: "appointment_outcome", code: "ready_to_pay", labels: L("Ready to pay", "Pronto a pagar", "Listo para pagar"), meta: { target_stage: "PAYMENT_ACTIVATION", workflow: "Deposit Follow-Up Workflow", weight: 0.9 } },
    { taxonomy: "appointment_outcome", code: "parent_discussion", labels: L("Parent discussion required", "Precisa de falar com o encarregado", "Requiere hablar con el tutor"), meta: { target_stage: "PARENT_CONTACT_RECEIVED", workflow: "Parent Approval Workflow", weight: 0.5 } },
    { taxonomy: "appointment_outcome", code: "financial_delay", labels: L("Financial delay", "Atraso financeiro", "Retraso financiero"), meta: { target_stage: "FINANCIAL_ALIGNMENT", workflow: "Financial Nurture Workflow", weight: 0.35 } },
    { taxonomy: "appointment_outcome", code: "future_applicant", labels: L("Future applicant", "Candidato futuro", "Candidato futuro"), meta: { target_stage: "NEW_LEAD", workflow: "Future Applicant Pipeline", weight: 0.15 } },
    { taxonomy: "appointment_outcome", code: "not_qualified", labels: L("Not qualified", "Não qualificado", "No cualificado"), meta: { target_stage: "DISQUALIFIED", workflow: "Archive or Low-Ticket Offer Workflow", weight: 0.02 } },
    { taxonomy: "obstacle", code: "needs_parent_approval", labels: L("Needs parent approval", "Precisa de aprovação do encarregado", "Necesita aprobación del tutor") },
    { taxonomy: "obstacle", code: "financial_constraints", labels: L("Financial constraints", "Limitações financeiras", "Limitaciones financieras") },
    { taxonomy: "obstacle", code: "comparing_options", labels: L("Comparing options", "A comparar opções", "Comparando opciones") },
    { taxonomy: "obstacle", code: "missing_documents", labels: L("Missing documents", "Documentos em falta", "Faltan documentos") },
    { taxonomy: "obstacle", code: "timing_not_right", labels: L("Timing not right", "Não é o momento", "No es el momento") },
    { taxonomy: "obstacle", code: "english_preparation_needed", labels: L("English preparation needed", "Precisa de preparação em inglês", "Necesita preparación de inglés") },
    { taxonomy: "obstacle", code: "other", labels: L("Other", "Outro", "Otro") },
    { taxonomy: "next_step", code: "send_payment_details", labels: L("Send payment details", "Enviar dados de pagamento", "Enviar datos de pago") },
    { taxonomy: "next_step", code: "follow_up_student", labels: L("Follow up with student", "Seguimento com o estudante", "Seguimiento con el estudiante") },
    { taxonomy: "next_step", code: "follow_up_parent", labels: L("Follow up with parent", "Seguimento com o encarregado", "Seguimiento con el tutor") },
    { taxonomy: "next_step", code: "request_documents", labels: L("Request documents", "Pedir documentos", "Pedir documentos") },
    { taxonomy: "next_step", code: "add_future_pipeline", labels: L("Add to future applicants", "Adicionar a candidatos futuros", "Añadir a candidatos futuros") },
    { taxonomy: "next_step", code: "close_opportunity", labels: L("Close opportunity", "Fechar oportunidade", "Cerrar oportunidad") },
    { taxonomy: "decision_maker", code: "present", labels: L("Joined the consultation", "Participou na consulta", "Participó en la consulta") },
    { taxonomy: "decision_maker", code: "informed", labels: L("Informed, not present", "Informado, não presente", "Informado, no presente") },
    { taxonomy: "decision_maker", code: "not_involved", labels: L("Not involved yet", "Ainda não envolvido", "Aún no participa") },
    { taxonomy: "stage_step", code: "NEW_LEAD", labels: L("New lead", "Novo lead", "Nuevo lead") },
    { taxonomy: "stage_step", code: "NAME_CAPTURED", labels: L("Name captured", "Nome recolhido", "Nombre recogido") },
    { taxonomy: "stage_step", code: "STRUCTURAL_CONFIRMATION", labels: L("Structural confirmation", "Confirmação estrutural", "Confirmación estructural") },
    { taxonomy: "stage_step", code: "COURSE_IDENTIFIED", labels: L("Course identified", "Curso identificado", "Curso identificado") },
    { taxonomy: "stage_step", code: "DESTINATION_IDENTIFIED", labels: L("Destination identified", "Destino identificado", "Destino identificado") },
    { taxonomy: "stage_step", code: "ACADEMIC_PROFILE_VERIFIED", labels: L("Academic profile verified", "Perfil académico verificado", "Perfil académico verificado") },
    { taxonomy: "stage_step", code: "DOCUMENT_REQUESTED", labels: L("Document requested", "Documento pedido", "Documento solicitado") },
    { taxonomy: "stage_step", code: "FINANCIAL_ALIGNMENT", labels: L("Financial alignment", "Alinhamento financeiro", "Alineación financiera") },
    { taxonomy: "stage_step", code: "PARENT_CONTACT_RECEIVED", labels: L("Parent contact received", "Contacto do encarregado recebido", "Contacto del tutor recibido") },
    { taxonomy: "stage_step", code: "BOOKING_REQUEST_CREATED", labels: L("Booking request created", "Pedido de marcação criado", "Solicitud de reserva creada") },
    { taxonomy: "stage_step", code: "BOOKING_CONFIRMATION_CALL", labels: L("Booking confirmation call", "Chamada de confirmação", "Llamada de confirmación") },
    { taxonomy: "stage_step", code: "SPECIALIST_CONSULTATION", labels: L("Specialist consultation", "Consulta com especialista", "Consulta con especialista") },
    { taxonomy: "stage_step", code: "PAYMENT_ACTIVATION", labels: L("Payment activation", "Ativação de pagamento", "Activación de pago") },
  ],
};

export const CLINIC: Blueprint = {
  code: "clinic",
  name: L("Clinic / Healthcare", "Clínica / Saúde", "Clínica / Salud"),
  locale: "es",
  timezone: "Europe/Madrid",
  currency: "EUR",
  terminology: {
    en: { record: "patient", records: "patients", appointment: "appointment", appointments: "appointments", offer: "treatment", offers: "treatments", specialist: "clinician" },
    pt: { record: "paciente", records: "pacientes", appointment: "consulta", appointments: "consultas", offer: "tratamento", offers: "tratamentos", specialist: "clínico" },
    es: { record: "paciente", records: "pacientes", appointment: "cita", appointments: "citas", offer: "tratamiento", offers: "tratamientos", specialist: "especialista" },
  },
  rules: {
    requireOutcomeBeforeStageExit: true,
    staleDays: 5,
    outcomeFields: ["obstacle", "readiness", "decision_maker", "next_step"],
    taxonomyLabels: { decision_maker: L("Insurance approval", "Aprovação do seguro", "Aprobación del seguro") },
  },
  pipelineName: "Patient journey",
  stages: [
    { label: "New enquiry", labels: L("New enquiry", "Novo pedido", "Nueva consulta"), keys: ["enquiry", "NEW_LEAD"], type: "open", slaHours: 4, funnelStep: "created" },
    { label: "Triage", labels: L("Triage", "Triagem", "Triaje"), keys: ["triage"], type: "open", slaHours: 24, funnelStep: "engaged" },
    { label: "Suitable", labels: L("Suitable for treatment", "Apto para tratamento", "Apto para tratamiento"), keys: ["suitable"], type: "open", slaHours: 24, funnelStep: "qualified" },
    { label: "To book", labels: L("Appointment to book", "Consulta por marcar", "Cita por reservar"), keys: ["to_book"], type: "open", slaHours: 12, funnelStep: "appointment_pending" },
    { label: "Booked", labels: L("Appointment booked", "Consulta marcada", "Cita reservada"), keys: ["booked"], type: "open", slaHours: null, funnelStep: "appointment_scheduled" },
    { label: "Attended", labels: L("Attended", "Compareceu", "Acudió"), keys: ["attended"], type: "open", slaHours: 48, funnelStep: "showed" },
    { label: "Quote sent", labels: L("Quote sent", "Orçamento enviado", "Presupuesto enviado"), keys: ["quote_sent"], type: "open", slaHours: 72, funnelStep: "payment_pending" },
    { label: "In treatment", labels: L("In treatment", "Em tratamento", "En tratamiento"), keys: ["in_treatment"], type: "won", slaHours: null, funnelStep: "won" },
    { label: "Not proceeding", labels: L("Not proceeding", "Não avança", "No continúa"), keys: ["not_proceeding"], type: "lost", slaHours: null, funnelStep: null },
  ],
  fields: [
    { code: "treatment", labels: L("Treatment of interest", "Tratamento de interesse", "Tratamiento de interés"), type: "picklist", group: "care", groupLabels: L("Care", "Cuidados", "Atención"), taxonomy: "treatment", required: true, showInList: true, showInCard: true, reportable: true },
    { code: "location", labels: L("Clinic location", "Clínica", "Sede"), type: "picklist", group: "care", groupLabels: L("Care", "Cuidados", "Atención"), taxonomy: "location", showInList: true, showInCard: true, reportable: true },
    { code: "insurer", labels: L("Insurer", "Seguradora", "Aseguradora"), type: "text", group: "insurance", groupLabels: L("Insurance", "Seguro", "Seguro"), showInList: true },
    { code: "insurance_approved", labels: L("Insurance approved", "Seguro aprovado", "Seguro aprobado"), type: "boolean", group: "insurance", groupLabels: L("Insurance", "Seguro", "Seguro") },
    { code: "date_of_birth", labels: L("Date of birth", "Data de nascimento", "Fecha de nacimiento"), type: "date", group: "patient", groupLabels: L("Patient", "Paciente", "Paciente") },
    { code: "quote_amount", labels: L("Quote amount", "Valor do orçamento", "Importe del presupuesto"), type: "money", group: "insurance", groupLabels: L("Insurance", "Seguro", "Seguro") },
  ],
  taxonomies: [
    ...COMMON_TAX,
    { taxonomy: "treatment", code: "implants", labels: L("Dental implants", "Implantes dentários", "Implantes dentales") },
    { taxonomy: "treatment", code: "orthodontics", labels: L("Orthodontics", "Ortodontia", "Ortodoncia") },
    { taxonomy: "treatment", code: "whitening", labels: L("Whitening", "Branqueamento", "Blanqueamiento") },
    { taxonomy: "treatment", code: "checkup", labels: L("Check-up", "Check-up", "Revisión") },
    { taxonomy: "location", code: "centro", labels: L("City centre", "Centro", "Centro") },
    { taxonomy: "location", code: "norte", labels: L("North clinic", "Clínica norte", "Clínica norte") },
    { taxonomy: "appointment_outcome", code: "treatment_accepted", labels: L("Treatment accepted", "Tratamento aceite", "Tratamiento aceptado"), meta: { target_stage: "quote_sent", weight: 0.85 } },
    { taxonomy: "appointment_outcome", code: "awaiting_insurance", labels: L("Awaiting insurance", "A aguardar seguro", "Pendiente del seguro"), meta: { target_stage: "attended", weight: 0.5 } },
    { taxonomy: "appointment_outcome", code: "thinking_it_over", labels: L("Thinking it over", "A pensar", "Lo está pensando"), meta: { target_stage: "attended", weight: 0.3 } },
    { taxonomy: "appointment_outcome", code: "no_show", labels: L("Did not attend", "Não compareceu", "No acudió"), meta: { target_stage: "to_book", weight: 0.1 } },
    { taxonomy: "appointment_outcome", code: "not_a_candidate", labels: L("Not a candidate", "Não é candidato", "No es candidato"), meta: { target_stage: "not_proceeding", weight: 0 } },
    { taxonomy: "obstacle", code: "cost", labels: L("Cost", "Custo", "Coste") },
    { taxonomy: "obstacle", code: "fear", labels: L("Anxiety about treatment", "Receio do tratamento", "Miedo al tratamiento") },
    { taxonomy: "obstacle", code: "timing", labels: L("Timing", "Momento", "Momento") },
    { taxonomy: "obstacle", code: "insurance", labels: L("Insurance cover", "Cobertura do seguro", "Cobertura del seguro") },
    { taxonomy: "obstacle", code: "second_opinion", labels: L("Wants a second opinion", "Quer segunda opinião", "Quiere segunda opinión") },
    { taxonomy: "next_step", code: "send_quote", labels: L("Send quote", "Enviar orçamento", "Enviar presupuesto") },
    { taxonomy: "next_step", code: "schedule_treatment", labels: L("Schedule treatment", "Marcar tratamento", "Programar tratamiento") },
    { taxonomy: "next_step", code: "request_insurance", labels: L("Request insurance approval", "Pedir aprovação do seguro", "Solicitar aprobación del seguro") },
    { taxonomy: "next_step", code: "call_back", labels: L("Call back", "Voltar a ligar", "Volver a llamar") },
    { taxonomy: "next_step", code: "close", labels: L("Close", "Fechar", "Cerrar") },
    { taxonomy: "decision_maker", code: "approved", labels: L("Approved", "Aprovado", "Aprobado") },
    { taxonomy: "decision_maker", code: "pending", labels: L("Pending", "Pendente", "Pendiente") },
    { taxonomy: "decision_maker", code: "self_pay", labels: L("Self-pay", "Pagamento próprio", "Pago particular") },
  ],
};

/** Used when a Space has no picklists yet, so the screens still work before a blueprint is applied. */
export const GENERIC_TAX: BlueprintTax[] = [
  ...COMMON_TAX,
  { taxonomy: "appointment_outcome", code: "moving_forward", labels: L("Moving forward", "Avança", "Avanza") },
  { taxonomy: "appointment_outcome", code: "needs_time", labels: L("Needs time", "Precisa de tempo", "Necesita tiempo") },
  { taxonomy: "appointment_outcome", code: "not_proceeding", labels: L("Not proceeding", "Não avança", "No continúa") },
  { taxonomy: "next_step", code: "follow_up", labels: L("Follow up", "Fazer seguimento", "Hacer seguimiento") },
  { taxonomy: "next_step", code: "send_proposal", labels: L("Send proposal", "Enviar proposta", "Enviar propuesta") },
  { taxonomy: "next_step", code: "close", labels: L("Close", "Fechar", "Cerrar") },
];

export const BLUEPRINTS: Blueprint[] = [EDUCATION, CLINIC];
export const findBlueprint = (code: string | null | undefined) => BLUEPRINTS.find((b) => b.code === code) ?? null;
