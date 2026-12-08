"""Explicit projections and sort order for additional read-only Brain Apito views."""

DATABASE = "brain_apito"
READER_ROLE = "mcp_brain_reader"


def view(fields, order, description):
    columns = tuple(fields.split())
    sort = tuple((key.removeprefix("-"), key.startswith("-")) for key in order.split())
    if not set(name for name, _ in sort).issubset(columns):
        raise ValueError("Ordem fora da projeção")
    return {"columns": columns, "sort": sort, "description": description}


READ_VIEWS = {
    "crm_insights.leads": view(
        "id title source contact_name status converted_deal_id created_at",
        "-created_at -id",
        "Entradas registradas no CRM por canal; pode incluir entradas importadas da Kommo.",
    ),
    "crm_insights.website_leads": view(
        "id title contact_name status converted_deal_id created_at utm_source utm_medium utm_campaign "
        "referrer_host google_click_signal microsoft_click_signal meta_click_signal",
        "-created_at -id",
        "Envios do formulário com atribuição registrada. Sem UTM ou referência, a origem permanece desconhecida.",
    ),
    "crm_insights.opportunities": view(
        "id name contact_id company_id amount stage pipeline_id pipeline_name follow_up_on captured_source "
        "lead_origin_override created_at last_stage_activity_at",
        "-last_stage_activity_at -id",
        "Oportunidades nativas e o último evento registrado de etapa. Edições em outros campos não têm data de atualização.",
    ),
    "crm_insights.tasks": view(
        "id title kind responsible due_on remind_at deal_id contact_id company_id created_at completed_at outcome",
        "-created_at -id",
        "Tarefas nativas por data de cadastro, com prazo e desfecho em campos separados.",
    ),
    "crm_insights.opportunity_history": view(
        "id deal_id stage activity occurred_at",
        "-occurred_at -id",
        "Histórico real de criação e mudança de etapa; registros anteriores ao início do histórico podem não ter uma entrada.",
    ),
    "crm_insights.lead_sources": view(
        "source utm_source utm_medium utm_campaign referrer_host leads_count first_lead_at last_lead_at",
        "-last_lead_at source utm_source utm_medium utm_campaign referrer_host",
        "Contagens de entradas do CRM por fonte registrada e atribuição do formulário.",
    ),
    "crm_insights.source_metadata": view(
        "dataset source records_count latest_at timestamp_kind",
        "-latest_at dataset",
        "Contagens e último horário observado. Use timestamp_kind para distinguir ocorrência, agenda e sincronização.",
    ),
    "crm_insights.operation_events": view(
        "id name venue_id partner_id deal_id contact_id staffing_event_id starts_at ends_at status proposal_price",
        "-starts_at -id",
        "Eventos de produção ordenados pela data agendada de início.",
    ),
    "crm_insights.inventory": view(
        "id name code category unit quantity reserved available minimum partner_id last_movement_at",
        "-last_movement_at -id",
        "Estoque e saldo, por data da última movimentação registrada.",
    ),
    "crm_insights.staffing": view(
        "event_id event_name starts_at ends_at role_id role_name capacity assigned_count confirmed_count declined_count "
        "awaiting_count shared_count last_response_at",
        "-starts_at -event_id role_id",
        "Vagas e respostas agregadas por evento e função, sem convites individuais.",
    ),
    "crm_insights.whatsapp_activity": view(
        "conversation_id last_message_at messages_count received_count sent_count oldest_stored_message_at "
        "latest_stored_message_at",
        "-last_message_at -conversation_id",
        "Totais e datas por conversa registrada, sem mensagens, números ou identificadores do provedor.",
    ),
    "crm_insights.integration_reports": view(
        "provider report_type period_start period_end captured_at payload",
        "-captured_at provider report_type -period_start -period_end",
        "Relatórios agregados capturados das integrações. Confira o período e a data da captura.",
    ),
    "kommo_import.incremental_health": view(
        "source account_id kind covered_through scan_from scan_until last_attempt_at last_success_at "
        "consecutive_failures last_failure_at last_error_code retry_at records_seen records_changed",
        "-last_success_at account_id kind",
        "Saúde da sincronização incremental. Sem execução confirmada, a cobertura recente ainda não foi comprovada.",
    ),
}
