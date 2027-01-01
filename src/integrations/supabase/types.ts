export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      activities: {
        Row: {
          actor_id: string | null
          actor_label: string | null
          actor_type: string
          backfilled: boolean
          channel: string | null
          created_at: string
          disposition_code: string | null
          event_type: string
          id: string
          lead_id: string | null
          metadata: NonNullable<Json>
          occurred_at: string
          phone_number: string | null
          pinned: boolean
          source_id: string | null
          source_table: string | null
          space_id: string
          summary: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          actor_label?: string | null
          actor_type?: string
          backfilled?: boolean
          channel?: string | null
          created_at?: string
          disposition_code?: string | null
          event_type: string
          id?: string
          lead_id?: string | null
          metadata?: NonNullable<Json>
          occurred_at?: string
          phone_number?: string | null
          pinned?: boolean
          source_id?: string | null
          source_table?: string | null
          space_id: string
          summary?: string | null
        }
        Update: {
          actor_id?: string | null
          actor_label?: string | null
          actor_type?: string
          backfilled?: boolean
          channel?: string | null
          created_at?: string
          disposition_code?: string | null
          event_type?: string
          id?: string
          lead_id?: string | null
          metadata?: NonNullable<Json>
          occurred_at?: string
          phone_number?: string | null
          pinned?: boolean
          source_id?: string | null
          source_table?: string | null
          space_id?: string
          summary?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "activities_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activities_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_configuration: {
        Row: {
          created_at: string
          custom_api_key: string | null
          custom_base_url: string | null
          custom_model: string | null
          custom_provider: string | null
          fallback_enabled: boolean
          id: string
          model: string
          provider_mode: string
          space_id: string | null
          system_prompt: string
          temperature: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          custom_api_key?: string | null
          custom_base_url?: string | null
          custom_model?: string | null
          custom_provider?: string | null
          fallback_enabled?: boolean
          id?: string
          model?: string
          provider_mode?: string
          space_id?: string | null
          system_prompt?: string
          temperature?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          custom_api_key?: string | null
          custom_base_url?: string | null
          custom_model?: string | null
          custom_provider?: string | null
          fallback_enabled?: boolean
          id?: string
          model?: string
          provider_mode?: string
          space_id?: string | null
          system_prompt?: string
          temperature?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_configuration_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_provider_pool: {
        Row: {
          api_key: string | null
          base_url: string | null
          created_at: string
          enabled: boolean
          id: string
          label: string
          models: string[]
          priority: number
          provider: string
          space_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          api_key?: string | null
          base_url?: string | null
          created_at?: string
          enabled?: boolean
          id?: string
          label?: string
          models?: string[]
          priority?: number
          provider?: string
          space_id?: string | null
          updated_at?: string
        }
        Update: {
          api_key?: string | null
          base_url?: string | null
          created_at?: string
          enabled?: boolean
          id?: string
          label?: string
          models?: string[]
          priority?: number
          provider?: string
          space_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_provider_pool_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_variables: {
        Row: {
          created_at: string
          description: string | null
          id: string
          space_id: string | null
          updated_at: string
          variable_name: string
          variable_value: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          space_id?: string | null
          updated_at?: string
          variable_name: string
          variable_value?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          space_id?: string | null
          updated_at?: string
          variable_name?: string
          variable_value?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_variables_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      appointments: {
        Row: {
          appointment_date: string | null
          appointment_type: string
          attendee_email: string | null
          calendar_id: string | null
          created_at: string
          duration_minutes: number
          external_booking_uid: string | null
          external_provider: string | null
          id: string
          lead_id: string | null
          lead_name: string | null
          meeting_url: string | null
          notes: string | null
          phone_number: string | null
          source: string | null
          space_id: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          appointment_date?: string | null
          appointment_type?: string
          attendee_email?: string | null
          calendar_id?: string | null
          created_at?: string
          duration_minutes?: number
          external_booking_uid?: string | null
          external_provider?: string | null
          id?: string
          lead_id?: string | null
          lead_name?: string | null
          meeting_url?: string | null
          notes?: string | null
          phone_number?: string | null
          source?: string | null
          space_id?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          appointment_date?: string | null
          appointment_type?: string
          attendee_email?: string | null
          calendar_id?: string | null
          created_at?: string
          duration_minutes?: number
          external_booking_uid?: string | null
          external_provider?: string | null
          id?: string
          lead_id?: string | null
          lead_name?: string | null
          meeting_url?: string | null
          notes?: string | null
          phone_number?: string | null
          source?: string | null
          space_id?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "appointments_calendar_id_fkey"
            columns: ["calendar_id"]
            isOneToOne: false
            referencedRelation: "calendars"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          actor_email: string | null
          actor_role: string | null
          created_at: string
          details: NonNullable<Json>
          entity_id: string | null
          entity_type: string | null
          id: string
          space_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_email?: string | null
          actor_role?: string | null
          created_at?: string
          details?: NonNullable<Json>
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          space_id?: string | null
        }
        Update: {
          action?: string
          actor_email?: string | null
          actor_role?: string | null
          created_at?: string
          details?: NonNullable<Json>
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          space_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      calendar_availability: {
        Row: {
          calendar_id: string
          created_at: string
          end_time: string
          id: string
          space_id: string | null
          start_time: string
          updated_at: string
          weekday: number
        }
        ComputedFields: never
        Insert: {
          calendar_id: string
          created_at?: string
          end_time?: string
          id?: string
          space_id?: string | null
          start_time?: string
          updated_at?: string
          weekday: number
        }
        Update: {
          calendar_id?: string
          created_at?: string
          end_time?: string
          id?: string
          space_id?: string | null
          start_time?: string
          updated_at?: string
          weekday?: number
        }
        Relationships: [
          {
            foreignKeyName: "calendar_availability_calendar_id_fkey"
            columns: ["calendar_id"]
            isOneToOne: false
            referencedRelation: "calendars"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calendar_availability_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      calendar_exceptions: {
        Row: {
          calendar_id: string
          closed: boolean
          created_at: string
          end_time: string | null
          exception_date: string
          id: string
          note: string | null
          space_id: string | null
          start_time: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          calendar_id: string
          closed?: boolean
          created_at?: string
          end_time?: string | null
          exception_date: string
          id?: string
          note?: string | null
          space_id?: string | null
          start_time?: string | null
          updated_at?: string
        }
        Update: {
          calendar_id?: string
          closed?: boolean
          created_at?: string
          end_time?: string | null
          exception_date?: string
          id?: string
          note?: string | null
          space_id?: string | null
          start_time?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "calendar_exceptions_calendar_id_fkey"
            columns: ["calendar_id"]
            isOneToOne: false
            referencedRelation: "calendars"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calendar_exceptions_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      calendars: {
        Row: {
          active: boolean
          buffer_minutes: number
          color: string
          created_at: string
          description: string | null
          id: string
          is_default: boolean
          max_days_ahead: number
          min_notice_minutes: number
          name: string
          slot_duration_minutes: number
          space_id: string | null
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          buffer_minutes?: number
          color?: string
          created_at?: string
          description?: string | null
          id?: string
          is_default?: boolean
          max_days_ahead?: number
          min_notice_minutes?: number
          name: string
          slot_duration_minutes?: number
          space_id?: string | null
          timezone?: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          buffer_minutes?: number
          color?: string
          created_at?: string
          description?: string | null
          id?: string
          is_default?: boolean
          max_days_ahead?: number
          min_notice_minutes?: number
          name?: string
          slot_duration_minutes?: number
          space_id?: string | null
          timezone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "calendars_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      call_callbacks: {
        Row: {
          agent_user_id: string | null
          created_at: string
          from_call_id: string | null
          id: string
          lead_id: string | null
          notes: string | null
          phone_number: string
          reason: string | null
          scheduled_at: string
          space_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          agent_user_id?: string | null
          created_at?: string
          from_call_id?: string | null
          id?: string
          lead_id?: string | null
          notes?: string | null
          phone_number: string
          reason?: string | null
          scheduled_at: string
          space_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          agent_user_id?: string | null
          created_at?: string
          from_call_id?: string | null
          id?: string
          lead_id?: string | null
          notes?: string | null
          phone_number?: string
          reason?: string | null
          scheduled_at?: string
          space_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      calls: {
        Row: {
          agent_user_id: string | null
          created_at: string
          direction: string
          disposition: string | null
          duration_seconds: number
          ended_at: string | null
          id: string
          lead_id: string | null
          notes: string | null
          phone_number: string
          provider: string | null
          provider_call_sid: string | null
          space_id: string
          started_at: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          agent_user_id?: string | null
          created_at?: string
          direction?: string
          disposition?: string | null
          duration_seconds?: number
          ended_at?: string | null
          id?: string
          lead_id?: string | null
          notes?: string | null
          phone_number: string
          provider?: string | null
          provider_call_sid?: string | null
          space_id: string
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          agent_user_id?: string | null
          created_at?: string
          direction?: string
          disposition?: string | null
          duration_seconds?: number
          ended_at?: string | null
          id?: string
          lead_id?: string | null
          notes?: string | null
          phone_number?: string
          provider?: string | null
          provider_call_sid?: string | null
          space_id?: string
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      campaign_recipients: {
        Row: {
          attempts: number
          campaign_id: string
          created_at: string
          delivered_at: string | null
          error: string | null
          id: string
          lead_id: string | null
          merge_data: NonNullable<Json>
          name: string | null
          opened_at: string | null
          phone_number: string
          replied_at: string | null
          sent_at: string | null
          space_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          campaign_id: string
          created_at?: string
          delivered_at?: string | null
          error?: string | null
          id?: string
          lead_id?: string | null
          merge_data?: NonNullable<Json>
          name?: string | null
          opened_at?: string | null
          phone_number: string
          replied_at?: string | null
          sent_at?: string | null
          space_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          campaign_id?: string
          created_at?: string
          delivered_at?: string | null
          error?: string | null
          id?: string
          lead_id?: string | null
          merge_data?: NonNullable<Json>
          name?: string | null
          opened_at?: string | null
          phone_number?: string
          replied_at?: string | null
          sent_at?: string | null
          space_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaign_recipients_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
        ]
      }
      campaigns: {
        Row: {
          batch_break_seconds: number
          batch_size: number
          buttons: NonNullable<Json>
          channel: string
          created_at: string
          created_by: string | null
          delay_seconds: number
          end_at: string | null
          id: string
          last_batch_at: string | null
          media: Json | null
          message_template: string
          message_variations: string[]
          name: string
          send_days: number[]
          send_rate_per_min: number
          send_timezone: string
          send_window_end: string | null
          send_window_start: string | null
          space_id: string
          start_at: string | null
          status: string
          template_variables: NonNullable<Json>
          updated_at: string
          waba_template_id: string | null
          workspace_id: string | null
        }
        ComputedFields: never
        Insert: {
          batch_break_seconds?: number
          batch_size?: number
          buttons?: NonNullable<Json>
          channel?: string
          created_at?: string
          created_by?: string | null
          delay_seconds?: number
          end_at?: string | null
          id?: string
          last_batch_at?: string | null
          media?: Json | null
          message_template?: string
          message_variations?: string[]
          name: string
          send_days?: number[]
          send_rate_per_min?: number
          send_timezone?: string
          send_window_end?: string | null
          send_window_start?: string | null
          space_id: string
          start_at?: string | null
          status?: string
          template_variables?: NonNullable<Json>
          updated_at?: string
          waba_template_id?: string | null
          workspace_id?: string | null
        }
        Update: {
          batch_break_seconds?: number
          batch_size?: number
          buttons?: NonNullable<Json>
          channel?: string
          created_at?: string
          created_by?: string | null
          delay_seconds?: number
          end_at?: string | null
          id?: string
          last_batch_at?: string | null
          media?: Json | null
          message_template?: string
          message_variations?: string[]
          name?: string
          send_days?: number[]
          send_rate_per_min?: number
          send_timezone?: string
          send_window_end?: string | null
          send_window_start?: string | null
          space_id?: string
          start_at?: string | null
          status?: string
          template_variables?: NonNullable<Json>
          updated_at?: string
          waba_template_id?: string | null
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "campaigns_waba_template_id_fkey"
            columns: ["waba_template_id"]
            isOneToOne: false
            referencedRelation: "waba_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      chatwoot_workspaces: {
        Row: {
          chatwoot_account_id: string | null
          chatwoot_api_token: string | null
          chatwoot_inbox_id: string | null
          chatwoot_url: string | null
          created_at: string
          enabled: boolean
          evolution_api_key: string | null
          evolution_instance: string | null
          evolution_url: string | null
          id: string
          is_default: boolean
          name: string
          provider_type: string
          space_id: string | null
          updated_at: string
          use_shared_ai: boolean
          wa_access_token: string | null
          wa_app_secret: string | null
          wa_business_account_id: string | null
          wa_default_template: string | null
          wa_phone_number_id: string | null
          wa_template_language: string | null
          wa_verify_token: string | null
        }
        ComputedFields: never
        Insert: {
          chatwoot_account_id?: string | null
          chatwoot_api_token?: string | null
          chatwoot_inbox_id?: string | null
          chatwoot_url?: string | null
          created_at?: string
          enabled?: boolean
          evolution_api_key?: string | null
          evolution_instance?: string | null
          evolution_url?: string | null
          id?: string
          is_default?: boolean
          name: string
          provider_type?: string
          space_id?: string | null
          updated_at?: string
          use_shared_ai?: boolean
          wa_access_token?: string | null
          wa_app_secret?: string | null
          wa_business_account_id?: string | null
          wa_default_template?: string | null
          wa_phone_number_id?: string | null
          wa_template_language?: string | null
          wa_verify_token?: string | null
        }
        Update: {
          chatwoot_account_id?: string | null
          chatwoot_api_token?: string | null
          chatwoot_inbox_id?: string | null
          chatwoot_url?: string | null
          created_at?: string
          enabled?: boolean
          evolution_api_key?: string | null
          evolution_instance?: string | null
          evolution_url?: string | null
          id?: string
          is_default?: boolean
          name?: string
          provider_type?: string
          space_id?: string | null
          updated_at?: string
          use_shared_ai?: boolean
          wa_access_token?: string | null
          wa_app_secret?: string | null
          wa_business_account_id?: string | null
          wa_default_template?: string | null
          wa_phone_number_id?: string | null
          wa_template_language?: string | null
          wa_verify_token?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "chatwoot_workspaces_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      client_attendance: {
        Row: {
          appointment_id: string
          attended: boolean
          marked_at: string
          space_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          appointment_id: string
          attended: boolean
          marked_at?: string
          space_id: string
          user_id: string
        }
        Update: {
          appointment_id?: string
          attended?: boolean
          marked_at?: string
          space_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_attendance_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      client_outcomes: {
        Row: {
          amount: number
          appointment_id: string | null
          client_name: string
          created_at: string
          currency: string | null
          delivered_at: string
          dispute_reason: string | null
          disputed_at: string | null
          id: string
          lead_id: string | null
          paid_at: string | null
          resolved_at: string | null
          service_label: string | null
          space_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount?: number
          appointment_id?: string | null
          client_name: string
          created_at?: string
          currency?: string | null
          delivered_at?: string
          dispute_reason?: string | null
          disputed_at?: string | null
          id?: string
          lead_id?: string | null
          paid_at?: string | null
          resolved_at?: string | null
          service_label?: string | null
          space_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          appointment_id?: string | null
          client_name?: string
          created_at?: string
          currency?: string | null
          delivered_at?: string
          dispute_reason?: string | null
          disputed_at?: string | null
          id?: string
          lead_id?: string | null
          paid_at?: string | null
          resolved_at?: string | null
          service_label?: string | null
          space_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_outcomes_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_outcomes_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          ai_resumed: boolean
          assigned_agent: string | null
          chatwoot_conversation_id: string | null
          created_at: string
          first_touch: Json | null
          first_touch_at: string | null
          human_takeover: boolean
          id: string
          last_touch: Json | null
          last_touch_at: string | null
          lead_id: string | null
          phone_number: string
          space_id: string | null
          status: string
          updated_at: string
          workspace_id: string | null
        }
        ComputedFields: never
        Insert: {
          ai_resumed?: boolean
          assigned_agent?: string | null
          chatwoot_conversation_id?: string | null
          created_at?: string
          first_touch?: Json | null
          first_touch_at?: string | null
          human_takeover?: boolean
          id?: string
          last_touch?: Json | null
          last_touch_at?: string | null
          lead_id?: string | null
          phone_number: string
          space_id?: string | null
          status?: string
          updated_at?: string
          workspace_id?: string | null
        }
        Update: {
          ai_resumed?: boolean
          assigned_agent?: string | null
          chatwoot_conversation_id?: string | null
          created_at?: string
          first_touch?: Json | null
          first_touch_at?: string | null
          human_takeover?: boolean
          id?: string
          last_touch?: Json | null
          last_touch_at?: string | null
          lead_id?: string | null
          phone_number?: string
          space_id?: string | null
          status?: string
          updated_at?: string
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "conversations_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      conversion_events: {
        Row: {
          actor: string | null
          attempts: number
          attribution_snapshot: Json | null
          cancelled_at: string | null
          cancelled_reason: string | null
          conversation_id: string | null
          created_at: string
          dedupe_key: string
          event_id: string
          event_name: string
          id: string
          last_error: string | null
          lead_id: string | null
          meta_event_name: string | null
          next_attempt_at: string | null
          occurred_at: string
          outcome_snapshot: NonNullable<Json>
          send_status: string
          sent_at: string | null
          source_id: string | null
          source_table: string | null
          space_id: string
          stage_snapshot: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          attempts?: number
          attribution_snapshot?: Json | null
          cancelled_at?: string | null
          cancelled_reason?: string | null
          conversation_id?: string | null
          created_at?: string
          dedupe_key: string
          event_id?: string
          event_name: string
          id?: string
          last_error?: string | null
          lead_id?: string | null
          meta_event_name?: string | null
          next_attempt_at?: string | null
          occurred_at?: string
          outcome_snapshot?: NonNullable<Json>
          send_status?: string
          sent_at?: string | null
          source_id?: string | null
          source_table?: string | null
          space_id: string
          stage_snapshot?: string | null
          updated_at?: string
        }
        Update: {
          actor?: string | null
          attempts?: number
          attribution_snapshot?: Json | null
          cancelled_at?: string | null
          cancelled_reason?: string | null
          conversation_id?: string | null
          created_at?: string
          dedupe_key?: string
          event_id?: string
          event_name?: string
          id?: string
          last_error?: string | null
          lead_id?: string | null
          meta_event_name?: string | null
          next_attempt_at?: string | null
          occurred_at?: string
          outcome_snapshot?: NonNullable<Json>
          send_status?: string
          sent_at?: string | null
          source_id?: string | null
          source_table?: string | null
          space_id?: string
          stage_snapshot?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversion_events_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversion_events_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      custom_fields: {
        Row: {
          active: boolean
          code: string
          created_at: string
          field_type: string
          filterable: boolean
          group_code: string
          group_labels: NonNullable<Json>
          id: string
          labels: NonNullable<Json>
          object: string
          position: number
          reportable: boolean
          required: boolean
          show_in_card: boolean
          show_in_list: boolean
          show_in_workspace: boolean
          source_column: string | null
          space_id: string
          taxonomy: string | null
          updated_at: string
          validation: NonNullable<Json>
          visible_roles: string[] | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          code: string
          created_at?: string
          field_type?: string
          filterable?: boolean
          group_code?: string
          group_labels?: NonNullable<Json>
          id?: string
          labels?: NonNullable<Json>
          object?: string
          position?: number
          reportable?: boolean
          required?: boolean
          show_in_card?: boolean
          show_in_list?: boolean
          show_in_workspace?: boolean
          source_column?: string | null
          space_id: string
          taxonomy?: string | null
          updated_at?: string
          validation?: NonNullable<Json>
          visible_roles?: string[] | null
        }
        Update: {
          active?: boolean
          code?: string
          created_at?: string
          field_type?: string
          filterable?: boolean
          group_code?: string
          group_labels?: NonNullable<Json>
          id?: string
          labels?: NonNullable<Json>
          object?: string
          position?: number
          reportable?: boolean
          required?: boolean
          show_in_card?: boolean
          show_in_list?: boolean
          show_in_workspace?: boolean
          source_column?: string | null
          space_id?: string
          taxonomy?: string | null
          updated_at?: string
          validation?: NonNullable<Json>
          visible_roles?: string[] | null
        }
        Relationships: [
          {
            foreignKeyName: "custom_fields_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      dial_campaign_members: {
        Row: {
          campaign_id: string
          created_at: string
          id: string
          lead_id: string | null
          phone_number: string
          position: number
          space_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          campaign_id: string
          created_at?: string
          id?: string
          lead_id?: string | null
          phone_number: string
          position?: number
          space_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          campaign_id?: string
          created_at?: string
          id?: string
          lead_id?: string | null
          phone_number?: string
          position?: number
          space_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      dial_campaigns: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          criteria: NonNullable<Json>
          id: string
          name: string
          source_type: string
          space_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          criteria?: NonNullable<Json>
          id?: string
          name: string
          source_type?: string
          space_id: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          criteria?: NonNullable<Json>
          id?: string
          name?: string
          source_type?: string
          space_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      education_settings: {
        Row: {
          active_destinations: string | null
          active_programs: string | null
          audio_delivery_format: string
          brand_name: string | null
          brand_tagline: string | null
          calcom_api_key: string | null
          calcom_booking_url: string | null
          calcom_enabled: boolean
          calcom_event_type_id: string | null
          calcom_notify_queue_id: string | null
          calcom_timezone: string | null
          calcom_webhook_secret: string | null
          chatwoot_account_id: string | null
          chatwoot_api_token: string | null
          chatwoot_inbox_id: string | null
          chatwoot_url: string | null
          company_email: string | null
          company_name: string
          company_phone: string | null
          id: string
          logo_dark_url: string | null
          logo_light_url: string | null
          logo_scale: number
          office_address: string | null
          scholarship_information: string | null
          space_id: string | null
          updated_at: string
          whatsapp_webhook_url: string | null
          working_hours: string | null
        }
        ComputedFields: never
        Insert: {
          active_destinations?: string | null
          active_programs?: string | null
          audio_delivery_format?: string
          brand_name?: string | null
          brand_tagline?: string | null
          calcom_api_key?: string | null
          calcom_booking_url?: string | null
          calcom_enabled?: boolean
          calcom_event_type_id?: string | null
          calcom_notify_queue_id?: string | null
          calcom_timezone?: string | null
          calcom_webhook_secret?: string | null
          chatwoot_account_id?: string | null
          chatwoot_api_token?: string | null
          chatwoot_inbox_id?: string | null
          chatwoot_url?: string | null
          company_email?: string | null
          company_name?: string
          company_phone?: string | null
          id?: string
          logo_dark_url?: string | null
          logo_light_url?: string | null
          logo_scale?: number
          office_address?: string | null
          scholarship_information?: string | null
          space_id?: string | null
          updated_at?: string
          whatsapp_webhook_url?: string | null
          working_hours?: string | null
        }
        Update: {
          active_destinations?: string | null
          active_programs?: string | null
          audio_delivery_format?: string
          brand_name?: string | null
          brand_tagline?: string | null
          calcom_api_key?: string | null
          calcom_booking_url?: string | null
          calcom_enabled?: boolean
          calcom_event_type_id?: string | null
          calcom_notify_queue_id?: string | null
          calcom_timezone?: string | null
          calcom_webhook_secret?: string | null
          chatwoot_account_id?: string | null
          chatwoot_api_token?: string | null
          chatwoot_inbox_id?: string | null
          chatwoot_url?: string | null
          company_email?: string | null
          company_name?: string
          company_phone?: string | null
          id?: string
          logo_dark_url?: string | null
          logo_light_url?: string | null
          logo_scale?: number
          office_address?: string | null
          scholarship_information?: string | null
          space_id?: string | null
          updated_at?: string
          whatsapp_webhook_url?: string | null
          working_hours?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "education_settings_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      http_actions: {
        Row: {
          created_at: string
          enabled: boolean
          headers: NonNullable<Json>
          id: string
          method: string
          name: string
          payload_template: string
          space_id: string | null
          trigger_stage: string
          updated_at: string
          url: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          enabled?: boolean
          headers?: NonNullable<Json>
          id?: string
          method?: string
          name: string
          payload_template?: string
          space_id?: string | null
          trigger_stage: string
          updated_at?: string
          url: string
        }
        Update: {
          created_at?: string
          enabled?: boolean
          headers?: NonNullable<Json>
          id?: string
          method?: string
          name?: string
          payload_template?: string
          space_id?: string | null
          trigger_stage?: string
          updated_at?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "http_actions_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      inbound_routes: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          did: string
          id: string
          no_answer_action: string
          ring_group_id: string | null
          space_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          did: string
          id?: string
          no_answer_action?: string
          ring_group_id?: string | null
          space_id: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          did?: string
          id?: string
          no_answer_action?: string
          ring_group_id?: string | null
          space_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      lead_attribution_touches: {
        Row: {
          ad_id: string | null
          body: string | null
          campaign_label: string | null
          channel: string
          conversation_id: string | null
          created_at: string
          ctwa_clid: string | null
          first_seen_at: string
          headline: string | null
          id: string
          keyword: string | null
          last_seen_at: string
          lead_id: string
          raw_referral: Json | null
          segment_label: string | null
          source_message_id: string | null
          source_method: string
          source_type: string | null
          source_url: string | null
          space_id: string
        }
        ComputedFields: never
        Insert: {
          ad_id?: string | null
          body?: string | null
          campaign_label?: string | null
          channel?: string
          conversation_id?: string | null
          created_at?: string
          ctwa_clid?: string | null
          first_seen_at?: string
          headline?: string | null
          id?: string
          keyword?: string | null
          last_seen_at?: string
          lead_id: string
          raw_referral?: Json | null
          segment_label?: string | null
          source_message_id?: string | null
          source_method: string
          source_type?: string | null
          source_url?: string | null
          space_id: string
        }
        Update: {
          ad_id?: string | null
          body?: string | null
          campaign_label?: string | null
          channel?: string
          conversation_id?: string | null
          created_at?: string
          ctwa_clid?: string | null
          first_seen_at?: string
          headline?: string | null
          id?: string
          keyword?: string | null
          last_seen_at?: string
          lead_id?: string
          raw_referral?: Json | null
          segment_label?: string | null
          source_message_id?: string | null
          source_method?: string
          source_type?: string | null
          source_url?: string | null
          space_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_attribution_touches_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_attribution_touches_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_notes: {
        Row: {
          author_label: string | null
          author_user_id: string | null
          body: string
          created_at: string
          id: string
          lead_id: string | null
          phone_number: string | null
          space_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          author_label?: string | null
          author_user_id?: string | null
          body: string
          created_at?: string
          id?: string
          lead_id?: string | null
          phone_number?: string | null
          space_id?: string | null
          updated_at?: string
        }
        Update: {
          author_label?: string | null
          author_user_id?: string | null
          body?: string
          created_at?: string
          id?: string
          lead_id?: string | null
          phone_number?: string | null
          space_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_notes_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_notes_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_opportunities: {
        Row: {
          created_at: string
          id: string
          lead_id: string
          liquidity: number
          notes: string | null
          offer_id: string | null
          space_id: string | null
          updated_at: string
          valuation: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          lead_id: string
          liquidity?: number
          notes?: string | null
          offer_id?: string | null
          space_id?: string | null
          updated_at?: string
          valuation?: number
        }
        Update: {
          created_at?: string
          id?: string
          lead_id?: string
          liquidity?: number
          notes?: string | null
          offer_id?: string | null
          space_id?: string | null
          updated_at?: string
          valuation?: number
        }
        Relationships: [
          {
            foreignKeyName: "lead_opportunities_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          academic_status: string | null
          change_actor: string | null
          chatwoot_contact_id: string | null
          chatwoot_conversation_id: string | null
          country_interest: string | null
          course_interest: string | null
          created_at: string
          custom_values: NonNullable<Json>
          document_received: boolean
          financial_alignment: string | null
          first_touch: Json | null
          first_touch_at: string | null
          id: string
          last_touch: Json | null
          last_touch_at: string | null
          lead_name: string | null
          next_action: string | null
          next_action_at: string | null
          notes: string | null
          owner_user_id: string | null
          parent_confirmation: string | null
          parent_phone: string | null
          passport_status: string | null
          phone_number: string
          qualification_status: string
          score: number | null
          source: string | null
          space_id: string | null
          stage_entered_at: string | null
          student_or_parent: string | null
          tags: string[]
          updated_at: string
          workspace_id: string | null
        }
        ComputedFields: never
        Insert: {
          academic_status?: string | null
          change_actor?: string | null
          chatwoot_contact_id?: string | null
          chatwoot_conversation_id?: string | null
          country_interest?: string | null
          course_interest?: string | null
          created_at?: string
          custom_values?: NonNullable<Json>
          document_received?: boolean
          financial_alignment?: string | null
          first_touch?: Json | null
          first_touch_at?: string | null
          id?: string
          last_touch?: Json | null
          last_touch_at?: string | null
          lead_name?: string | null
          next_action?: string | null
          next_action_at?: string | null
          notes?: string | null
          owner_user_id?: string | null
          parent_confirmation?: string | null
          parent_phone?: string | null
          passport_status?: string | null
          phone_number: string
          qualification_status?: string
          score?: number | null
          source?: string | null
          space_id?: string | null
          stage_entered_at?: string | null
          student_or_parent?: string | null
          tags?: string[]
          updated_at?: string
          workspace_id?: string | null
        }
        Update: {
          academic_status?: string | null
          change_actor?: string | null
          chatwoot_contact_id?: string | null
          chatwoot_conversation_id?: string | null
          country_interest?: string | null
          course_interest?: string | null
          created_at?: string
          custom_values?: NonNullable<Json>
          document_received?: boolean
          financial_alignment?: string | null
          first_touch?: Json | null
          first_touch_at?: string | null
          id?: string
          last_touch?: Json | null
          last_touch_at?: string | null
          lead_name?: string | null
          next_action?: string | null
          next_action_at?: string | null
          notes?: string | null
          owner_user_id?: string | null
          parent_confirmation?: string | null
          parent_phone?: string | null
          passport_status?: string | null
          phone_number?: string
          qualification_status?: string
          score?: number | null
          source?: string | null
          space_id?: string | null
          stage_entered_at?: string | null
          student_or_parent?: string | null
          tags?: string[]
          updated_at?: string
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "leads_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      meeting_outcomes: {
        Row: {
          appointment_id: string | null
          commitment_level: string | null
          created_at: string
          follow_up_date: string | null
          id: string
          internal_notes: string | null
          lead_id: string | null
          lead_name: string | null
          main_obstacle: string | null
          meeting_date: string
          next_action: string | null
          outcome: string
          override_reason: string | null
          phone_number: string
          recorded_by: string | null
          space_id: string | null
          updated_at: string
          values: NonNullable<Json>
          workflow_triggered: string | null
        }
        ComputedFields: never
        Insert: {
          appointment_id?: string | null
          commitment_level?: string | null
          created_at?: string
          follow_up_date?: string | null
          id?: string
          internal_notes?: string | null
          lead_id?: string | null
          lead_name?: string | null
          main_obstacle?: string | null
          meeting_date?: string
          next_action?: string | null
          outcome: string
          override_reason?: string | null
          phone_number: string
          recorded_by?: string | null
          space_id?: string | null
          updated_at?: string
          values?: NonNullable<Json>
          workflow_triggered?: string | null
        }
        Update: {
          appointment_id?: string | null
          commitment_level?: string | null
          created_at?: string
          follow_up_date?: string | null
          id?: string
          internal_notes?: string | null
          lead_id?: string | null
          lead_name?: string | null
          main_obstacle?: string | null
          meeting_date?: string
          next_action?: string | null
          outcome?: string
          override_reason?: string | null
          phone_number?: string
          recorded_by?: string | null
          space_id?: string | null
          updated_at?: string
          values?: NonNullable<Json>
          workflow_triggered?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "meeting_outcomes_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meeting_outcomes_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_reads: {
        Row: {
          id: string
          notification_id: string
          read_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          notification_id: string
          read_at?: string
          user_id: string
        }
        Update: {
          id?: string
          notification_id?: string
          read_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_reads_notification_id_fkey"
            columns: ["notification_id"]
            isOneToOne: false
            referencedRelation: "notifications"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string | null
          created_at: string
          created_by: string | null
          id: string
          kind: string
          link_phone: string | null
          read_at: string | null
          space_id: string | null
          target_role: Database["public"]["Enums"]["app_role"] | null
          ticket_id: string | null
          title: string
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: string
          link_phone?: string | null
          read_at?: string | null
          space_id?: string | null
          target_role?: Database["public"]["Enums"]["app_role"] | null
          ticket_id?: string | null
          title: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          body?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: string
          link_phone?: string | null
          read_at?: string | null
          space_id?: string | null
          target_role?: Database["public"]["Enums"]["app_role"] | null
          ticket_id?: string | null
          title?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notifications_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      offers: {
        Row: {
          created_at: string
          currency: string
          default_valuation: number
          description: string | null
          enabled: boolean
          expected_liquidity: number
          id: string
          name: string
          pipeline_id: string | null
          products: string | null
          space_id: string | null
          stage: string
          stages: string[]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          currency?: string
          default_valuation?: number
          description?: string | null
          enabled?: boolean
          expected_liquidity?: number
          id?: string
          name: string
          pipeline_id?: string | null
          products?: string | null
          space_id?: string | null
          stage?: string
          stages?: string[]
          updated_at?: string
        }
        Update: {
          created_at?: string
          currency?: string
          default_valuation?: number
          description?: string | null
          enabled?: boolean
          expected_liquidity?: number
          id?: string
          name?: string
          pipeline_id?: string | null
          products?: string | null
          space_id?: string | null
          stage?: string
          stages?: string[]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "offers_pipeline_id_fkey"
            columns: ["pipeline_id"]
            isOneToOne: false
            referencedRelation: "pipelines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "offers_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      pipeline_stages: {
        Row: {
          created_at: string
          funnel_step: string | null
          id: string
          label: string
          labels: NonNullable<Json>
          pipeline_id: string
          position: number
          sla_hours: number | null
          space_id: string | null
          stage_keys: string[]
          stage_type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          funnel_step?: string | null
          id?: string
          label: string
          labels?: NonNullable<Json>
          pipeline_id: string
          position?: number
          sla_hours?: number | null
          space_id?: string | null
          stage_keys?: string[]
          stage_type?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          funnel_step?: string | null
          id?: string
          label?: string
          labels?: NonNullable<Json>
          pipeline_id?: string
          position?: number
          sla_hours?: number | null
          space_id?: string | null
          stage_keys?: string[]
          stage_type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pipeline_stages_pipeline_id_fkey"
            columns: ["pipeline_id"]
            isOneToOne: false
            referencedRelation: "pipelines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pipeline_stages_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      pipelines: {
        Row: {
          created_at: string
          id: string
          is_default: boolean
          name: string
          position: number
          space_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_default?: boolean
          name: string
          position?: number
          space_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_default?: boolean
          name?: string
          position?: number
          space_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pipelines_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          email: string | null
          full_name: string | null
          id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string | null
          full_name?: string | null
          id?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          email?: string | null
          full_name?: string | null
          id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      prompt_versions: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          space_id: string | null
          system_prompt: string
          version_number: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          space_id?: string | null
          system_prompt?: string
          version_number?: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          space_id?: string | null
          system_prompt?: string
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "prompt_versions_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      report_ai_settings: {
        Row: {
          api_key: string | null
          base_url: string | null
          created_at: string
          id: string
          mode: string
          model: string | null
          provider: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          api_key?: string | null
          base_url?: string | null
          created_at?: string
          id?: string
          mode?: string
          model?: string | null
          provider?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          api_key?: string | null
          base_url?: string | null
          created_at?: string
          id?: string
          mode?: string
          model?: string | null
          provider?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      report_conversations: {
        Row: {
          created_at: string
          id: string
          messages: NonNullable<Json>
          space_id: string | null
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          messages?: NonNullable<Json>
          space_id?: string | null
          title?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          messages?: NonNullable<Json>
          space_id?: string | null
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_conversations_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      responder_agent_variables: {
        Row: {
          agent_id: string
          created_at: string
          description: string | null
          id: string
          updated_at: string
          variable_name: string
          variable_value: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          created_at?: string
          description?: string | null
          id?: string
          updated_at?: string
          variable_name: string
          variable_value?: string
        }
        Update: {
          agent_id?: string
          created_at?: string
          description?: string | null
          id?: string
          updated_at?: string
          variable_name?: string
          variable_value?: string
        }
        Relationships: [
          {
            foreignKeyName: "responder_agent_variables_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "responder_agents"
            referencedColumns: ["id"]
          },
        ]
      }
      responder_agents: {
        Row: {
          created_at: string
          custom_api_key: string | null
          custom_base_url: string | null
          custom_model: string | null
          custom_provider: string | null
          description: string | null
          enabled: boolean
          id: string
          inherit_variables: boolean
          model: string
          name: string
          provider_mode: string
          space_id: string | null
          system_prompt: string
          temperature: number
          updated_at: string
          workspace_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          custom_api_key?: string | null
          custom_base_url?: string | null
          custom_model?: string | null
          custom_provider?: string | null
          description?: string | null
          enabled?: boolean
          id?: string
          inherit_variables?: boolean
          model?: string
          name: string
          provider_mode?: string
          space_id?: string | null
          system_prompt?: string
          temperature?: number
          updated_at?: string
          workspace_id?: string | null
        }
        Update: {
          created_at?: string
          custom_api_key?: string | null
          custom_base_url?: string | null
          custom_model?: string | null
          custom_provider?: string | null
          description?: string | null
          enabled?: boolean
          id?: string
          inherit_variables?: boolean
          model?: string
          name?: string
          provider_mode?: string
          space_id?: string | null
          system_prompt?: string
          temperature?: number
          updated_at?: string
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "responder_agents_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ring_group_members: {
        Row: {
          created_at: string
          id: string
          position: number
          ring_group_id: string
          space_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          position?: number
          ring_group_id: string
          space_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          position?: number
          ring_group_id?: string
          space_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      ring_groups: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          id: string
          name: string
          ring_seconds: number
          space_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          ring_seconds?: number
          space_id: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          ring_seconds?: number
          space_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      scheduled_messages: {
        Row: {
          chatwoot_conversation_id: string | null
          created_at: string
          created_by: string | null
          error: string | null
          id: string
          message_content: string
          phone_number: string
          scheduled_for: string
          sent_at: string | null
          space_id: string | null
          status: string
          updated_at: string
          workspace_id: string | null
        }
        ComputedFields: never
        Insert: {
          chatwoot_conversation_id?: string | null
          created_at?: string
          created_by?: string | null
          error?: string | null
          id?: string
          message_content: string
          phone_number: string
          scheduled_for: string
          sent_at?: string | null
          space_id?: string | null
          status?: string
          updated_at?: string
          workspace_id?: string | null
        }
        Update: {
          chatwoot_conversation_id?: string | null
          created_at?: string
          created_by?: string | null
          error?: string | null
          id?: string
          message_content?: string
          phone_number?: string
          scheduled_for?: string
          sent_at?: string | null
          space_id?: string | null
          status?: string
          updated_at?: string
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "scheduled_messages_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      space_client_portal: {
        Row: {
          branding: NonNullable<Json>
          created_at: string
          dispute_window_days: number
          monthly_goal: number
          plan_flags: NonNullable<Json>
          space_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          branding?: NonNullable<Json>
          created_at?: string
          dispute_window_days?: number
          monthly_goal?: number
          plan_flags?: NonNullable<Json>
          space_id: string
          updated_at?: string
        }
        Update: {
          branding?: NonNullable<Json>
          created_at?: string
          dispute_window_days?: number
          monthly_goal?: number
          plan_flags?: NonNullable<Json>
          space_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "space_client_portal_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: true
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      space_conversion_settings: {
        Row: {
          access_token: string | null
          capture_enabled: boolean
          created_at: string
          dataset_id: string | null
          dry_run: boolean
          event_mapping: NonNullable<Json>
          hashed_fallback_consent: boolean
          hashed_fallback_enabled: boolean
          keyword_mapping: NonNullable<Json>
          max_attempts: number
          page_id: string | null
          send_enabled: boolean
          space_id: string
          test_event_code: string | null
          updated_at: string
          whatsapp_business_account_id: string | null
        }
        ComputedFields: never
        Insert: {
          access_token?: string | null
          capture_enabled?: boolean
          created_at?: string
          dataset_id?: string | null
          dry_run?: boolean
          event_mapping?: NonNullable<Json>
          hashed_fallback_consent?: boolean
          hashed_fallback_enabled?: boolean
          keyword_mapping?: NonNullable<Json>
          max_attempts?: number
          page_id?: string | null
          send_enabled?: boolean
          space_id: string
          test_event_code?: string | null
          updated_at?: string
          whatsapp_business_account_id?: string | null
        }
        Update: {
          access_token?: string | null
          capture_enabled?: boolean
          created_at?: string
          dataset_id?: string | null
          dry_run?: boolean
          event_mapping?: NonNullable<Json>
          hashed_fallback_consent?: boolean
          hashed_fallback_enabled?: boolean
          keyword_mapping?: NonNullable<Json>
          max_attempts?: number
          page_id?: string | null
          send_enabled?: boolean
          space_id?: string
          test_event_code?: string | null
          updated_at?: string
          whatsapp_business_account_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "space_conversion_settings_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: true
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      space_members: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          space_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          space_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          space_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "space_members_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      space_settings: {
        Row: {
          blueprint_code: string | null
          created_at: string
          currency: string
          locale: string
          rules: NonNullable<Json>
          space_id: string
          terminology: NonNullable<Json>
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          blueprint_code?: string | null
          created_at?: string
          currency?: string
          locale?: string
          rules?: NonNullable<Json>
          space_id: string
          terminology?: NonNullable<Json>
          timezone?: string
          updated_at?: string
        }
        Update: {
          blueprint_code?: string | null
          created_at?: string
          currency?: string
          locale?: string
          rules?: NonNullable<Json>
          space_id?: string
          terminology?: NonNullable<Json>
          timezone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "space_settings_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: true
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      spaces: {
        Row: {
          created_at: string
          feature_flags: NonNullable<Json>
          id: string
          is_default: boolean
          limits: NonNullable<Json>
          name: string
          plan: string
          slug: string | null
          status: Database["public"]["Enums"]["space_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          feature_flags?: NonNullable<Json>
          id?: string
          is_default?: boolean
          limits?: NonNullable<Json>
          name: string
          plan?: string
          slug?: string | null
          status?: Database["public"]["Enums"]["space_status"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          feature_flags?: NonNullable<Json>
          id?: string
          is_default?: boolean
          limits?: NonNullable<Json>
          name?: string
          plan?: string
          slug?: string | null
          status?: Database["public"]["Enums"]["space_status"]
          updated_at?: string
        }
        Relationships: []
      }
      stage_opportunity_settings: {
        Row: {
          created_at: string
          id: string
          liquidity: number
          offer_id: string | null
          space_id: string | null
          stage: string
          updated_at: string
          valuation: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          liquidity?: number
          offer_id?: string | null
          space_id?: string | null
          stage: string
          updated_at?: string
          valuation?: number
        }
        Update: {
          created_at?: string
          id?: string
          liquidity?: number
          offer_id?: string | null
          space_id?: string | null
          stage?: string
          updated_at?: string
          valuation?: number
        }
        Relationships: [
          {
            foreignKeyName: "stage_opportunity_settings_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      tags: {
        Row: {
          color: string
          created_at: string
          id: string
          name: string
          space_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          color?: string
          created_at?: string
          id?: string
          name: string
          space_id?: string | null
          updated_at?: string
        }
        Update: {
          color?: string
          created_at?: string
          id?: string
          name?: string
          space_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tags_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      taxonomy_values: {
        Row: {
          active: boolean
          code: string
          created_at: string
          id: string
          labels: NonNullable<Json>
          meta: NonNullable<Json>
          position: number
          space_id: string
          taxonomy: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          code: string
          created_at?: string
          id?: string
          labels?: NonNullable<Json>
          meta?: NonNullable<Json>
          position?: number
          space_id: string
          taxonomy: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          code?: string
          created_at?: string
          id?: string
          labels?: NonNullable<Json>
          meta?: NonNullable<Json>
          position?: number
          space_id?: string
          taxonomy?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "taxonomy_values_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ticket_events: {
        Row: {
          actor_label: string | null
          actor_user_id: string | null
          created_at: string
          detail: string | null
          id: string
          kind: string
          space_id: string | null
          ticket_id: string
        }
        ComputedFields: never
        Insert: {
          actor_label?: string | null
          actor_user_id?: string | null
          created_at?: string
          detail?: string | null
          id?: string
          kind: string
          space_id?: string | null
          ticket_id: string
        }
        Update: {
          actor_label?: string | null
          actor_user_id?: string | null
          created_at?: string
          detail?: string | null
          id?: string
          kind?: string
          space_id?: string | null
          ticket_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ticket_events_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ticket_events_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      ticket_queue_members: {
        Row: {
          created_at: string
          id: string
          queue_id: string
          space_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          queue_id: string
          space_id?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          queue_id?: string
          space_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ticket_queue_members_queue_id_fkey"
            columns: ["queue_id"]
            isOneToOne: false
            referencedRelation: "ticket_queues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ticket_queue_members_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ticket_queues: {
        Row: {
          ai_handoff_stages: string[]
          color: string
          created_at: string
          description: string | null
          id: string
          is_ai_default: boolean
          name: string
          position: number
          space_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          ai_handoff_stages?: string[]
          color?: string
          created_at?: string
          description?: string | null
          id?: string
          is_ai_default?: boolean
          name: string
          position?: number
          space_id?: string | null
          updated_at?: string
        }
        Update: {
          ai_handoff_stages?: string[]
          color?: string
          created_at?: string
          description?: string | null
          id?: string
          is_ai_default?: boolean
          name?: string
          position?: number
          space_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ticket_queues_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      tickets: {
        Row: {
          assigned_user_id: string | null
          closed_at: string | null
          conversation_id: string | null
          created_at: string
          created_by: string | null
          created_by_kind: string
          id: string
          lead_id: string | null
          notes: string | null
          phone_number: string | null
          priority: string
          queue_id: string | null
          space_id: string | null
          status: string
          subject: string
          tags: string[]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_user_id?: string | null
          closed_at?: string | null
          conversation_id?: string | null
          created_at?: string
          created_by?: string | null
          created_by_kind?: string
          id?: string
          lead_id?: string | null
          notes?: string | null
          phone_number?: string | null
          priority?: string
          queue_id?: string | null
          space_id?: string | null
          status?: string
          subject: string
          tags?: string[]
          updated_at?: string
        }
        Update: {
          assigned_user_id?: string | null
          closed_at?: string | null
          conversation_id?: string | null
          created_at?: string
          created_by?: string | null
          created_by_kind?: string
          id?: string
          lead_id?: string | null
          notes?: string | null
          phone_number?: string | null
          priority?: string
          queue_id?: string | null
          space_id?: string | null
          status?: string
          subject?: string
          tags?: string[]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tickets_queue_id_fkey"
            columns: ["queue_id"]
            isOneToOne: false
            referencedRelation: "ticket_queues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tickets_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      user_permissions: {
        Row: {
          created_at: string
          id: string
          permission: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          permission: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          permission?: string
          user_id?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      voip_settings: {
        Row: {
          created_at: string
          enabled: boolean
          id: string
          inbound_enabled: boolean
          provider: string
          sip_display_name: string | null
          sip_domain: string | null
          sip_password: string | null
          sip_uri: string | null
          sip_username: string | null
          sip_ws_server: string | null
          space_id: string
          twilio_account_sid: string | null
          twilio_api_key_secret: string | null
          twilio_api_key_sid: string | null
          twilio_caller_id: string | null
          twilio_twiml_app_sid: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          enabled?: boolean
          id?: string
          inbound_enabled?: boolean
          provider?: string
          sip_display_name?: string | null
          sip_domain?: string | null
          sip_password?: string | null
          sip_uri?: string | null
          sip_username?: string | null
          sip_ws_server?: string | null
          space_id: string
          twilio_account_sid?: string | null
          twilio_api_key_secret?: string | null
          twilio_api_key_sid?: string | null
          twilio_caller_id?: string | null
          twilio_twiml_app_sid?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          enabled?: boolean
          id?: string
          inbound_enabled?: boolean
          provider?: string
          sip_display_name?: string | null
          sip_domain?: string | null
          sip_password?: string | null
          sip_uri?: string | null
          sip_username?: string | null
          sip_ws_server?: string | null
          space_id?: string
          twilio_account_sid?: string | null
          twilio_api_key_secret?: string | null
          twilio_api_key_sid?: string | null
          twilio_caller_id?: string | null
          twilio_twiml_app_sid?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      waba_templates: {
        Row: {
          category: string
          components: NonNullable<Json>
          created_at: string
          created_by: string | null
          id: string
          language: string
          last_synced_at: string | null
          meta_template_id: string | null
          name: string
          rejection_reason: string | null
          space_id: string
          status: string
          submitted_at: string | null
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          category?: string
          components?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          id?: string
          language?: string
          last_synced_at?: string | null
          meta_template_id?: string | null
          name: string
          rejection_reason?: string | null
          space_id: string
          status?: string
          submitted_at?: string | null
          updated_at?: string
          workspace_id: string
        }
        Update: {
          category?: string
          components?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          id?: string
          language?: string
          last_synced_at?: string | null
          meta_template_id?: string | null
          name?: string
          rejection_reason?: string | null
          space_id?: string
          status?: string
          submitted_at?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "waba_templates_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waba_templates_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "chatwoot_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_messages: {
        Row: {
          ai_response: string | null
          attachment_kind: string | null
          attachment_mime: string | null
          attachment_path: string | null
          attachment_url: string | null
          campaign_id: string | null
          delivered_at: string | null
          delivery_error: string | null
          delivery_status: string | null
          id: string
          message_content: string
          message_type: string
          phone_number: string
          processed: boolean
          read_at: string | null
          received_at: string
          sender: string
          space_id: string | null
          wamid: string | null
        }
        ComputedFields: never
        Insert: {
          ai_response?: string | null
          attachment_kind?: string | null
          attachment_mime?: string | null
          attachment_path?: string | null
          attachment_url?: string | null
          campaign_id?: string | null
          delivered_at?: string | null
          delivery_error?: string | null
          delivery_status?: string | null
          id?: string
          message_content?: string
          message_type?: string
          phone_number: string
          processed?: boolean
          read_at?: string | null
          received_at?: string
          sender?: string
          space_id?: string | null
          wamid?: string | null
        }
        Update: {
          ai_response?: string | null
          attachment_kind?: string | null
          attachment_mime?: string | null
          attachment_path?: string | null
          attachment_url?: string | null
          campaign_id?: string | null
          delivered_at?: string | null
          delivery_error?: string | null
          delivery_status?: string | null
          id?: string
          message_content?: string
          message_type?: string
          phone_number?: string
          processed?: boolean
          read_at?: string | null
          received_at?: string
          sender?: string
          space_id?: string | null
          wamid?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_messages_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_messages_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workflow_enrollments: {
        Row: {
          created_at: string
          current_node_id: string | null
          current_step: number
          goal_at: string | null
          id: string
          last_step_at: string | null
          lead_id: string | null
          next_run_at: string | null
          phone_number: string
          reacted: boolean
          space_id: string | null
          status: string
          updated_at: string
          workflow_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          current_node_id?: string | null
          current_step?: number
          goal_at?: string | null
          id?: string
          last_step_at?: string | null
          lead_id?: string | null
          next_run_at?: string | null
          phone_number: string
          reacted?: boolean
          space_id?: string | null
          status?: string
          updated_at?: string
          workflow_id: string
        }
        Update: {
          created_at?: string
          current_node_id?: string | null
          current_step?: number
          goal_at?: string | null
          id?: string
          last_step_at?: string | null
          lead_id?: string | null
          next_run_at?: string | null
          phone_number?: string
          reacted?: boolean
          space_id?: string | null
          status?: string
          updated_at?: string
          workflow_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workflow_enrollments_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workflow_enrollments_workflow_id_fkey"
            columns: ["workflow_id"]
            isOneToOne: false
            referencedRelation: "workflows"
            referencedColumns: ["id"]
          },
        ]
      }
      workflows: {
        Row: {
          agent_id: string | null
          created_at: string
          description: string | null
          enabled: boolean
          graph: NonNullable<Json>
          id: string
          name: string
          space_id: string | null
          trigger_config: NonNullable<Json>
          trigger_segment: string
          trigger_type: string
          updated_at: string
          workspace_id: string | null
        }
        ComputedFields: never
        Insert: {
          agent_id?: string | null
          created_at?: string
          description?: string | null
          enabled?: boolean
          graph?: NonNullable<Json>
          id?: string
          name: string
          space_id?: string | null
          trigger_config?: NonNullable<Json>
          trigger_segment?: string
          trigger_type?: string
          updated_at?: string
          workspace_id?: string | null
        }
        Update: {
          agent_id?: string | null
          created_at?: string
          description?: string | null
          enabled?: boolean
          graph?: NonNullable<Json>
          id?: string
          name?: string
          space_id?: string | null
          trigger_config?: NonNullable<Json>
          trigger_segment?: string
          trigger_type?: string
          updated_at?: string
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "workflows_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      phone_key: { Args: { p: string }; Returns: string }
    }
    Enums: {
      app_role: "super_admin" | "admin" | "agent" | "client"
      space_status: "active" | "suspended"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["super_admin", "admin", "agent", "client"],
      space_status: ["active", "suspended"],
    },
  },
} as const
