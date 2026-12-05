<?php
/**
 * Plugin Name: Apito de Mestre — formulário no CRM
 * Description: Encaminha o formulário de contato ao funil comercial da Apito.
 * Version: 1.1.0
 */

defined('ABSPATH') || exit;

function apito_crm_form_token() {
    return defined('APITO_CRM_WEBSITE_LEAD_TOKEN') ? APITO_CRM_WEBSITE_LEAD_TOKEN : '';
}

add_action('wp_enqueue_scripts', static function () {
    if (apito_crm_form_token() !== '') {
        $script = is_file(__DIR__ . '/attribution.js') ? 'attribution.js' : 'apito-crm-attribution.js';
        wp_enqueue_script('apito-crm-attribution', plugins_url($script, __FILE__), [], '1.1.0', true);
    }
});

add_action('elementor_pro/forms/new_record', static function ($record) {
    if (apito_crm_form_token() === '' || $record->get_form_settings('form_name') !== 'Forms Whats') {
        return;
    }
    $submitted_id = $_POST['form_id'] ?? '';
    $form_id = is_string($submitted_id) ? sanitize_key(wp_unslash($submitted_id)) : '';
    if ($form_id !== 'adff608') {
        return;
    }

    $fields = $record->get('fields');
    $read_field = static function ($key) use ($fields) {
        $value = $fields[$key]['value'] ?? '';
        return is_scalar($value) ? sanitize_text_field((string) $value) : '';
    };
    $attribution = [];
    $provided = isset($_POST['apito_utm']) && is_array($_POST['apito_utm']) ? wp_unslash($_POST['apito_utm']) : [];
    foreach (['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as $key) {
        if (isset($provided[$key]) && is_string($provided[$key])) {
            $attribution[$key] = sanitize_text_field($provided[$key]);
        }
    }
    $host = $provided['referrer_host'] ?? '';
    if (is_string($host) && strlen($host) <= 253
        && preg_match('/\A(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\z/', $host)
        && !preg_match('/(?:\A|\.)apitodemestre\.com\.br\z/', $host)) {
        $attribution['referrer_host'] = $host;
    }
    $markers = isset($provided['click_signals']) && is_array($provided['click_signals']) ? $provided['click_signals'] : [];
    foreach (['gclid', 'gbraid', 'wbraid', 'msclkid', 'fbclid'] as $key) {
        if (($markers[$key] ?? '') === '1') {
            $attribution['click_signals'][] = $key;
        }
    }

    apito_crm_form_deliver([
        'reference' => wp_generate_uuid4(),
        'name' => $read_field('nome'),
        'phone' => $read_field('whats'),
        'service' => $read_field('servico'),
        'attendees' => $read_field('pessoas'),
        'attendance' => $read_field('atendimento'),
        'attribution' => $attribution,
    ], 0);
});

function apito_crm_form_deliver($payload, $attempt) {
    $token = apito_crm_form_token();
    if ($token === '') {
        return;
    }

    $response = wp_remote_post('https://crm-apito.vercel.app/api/website-leads', [
        'timeout' => 6,
        'redirection' => 0,
        'headers' => ['Content-Type' => 'application/json', 'Authorization' => 'Bearer ' . $token],
        'body' => wp_json_encode($payload),
    ]);
    $status = is_wp_error($response) ? 0 : wp_remote_retrieve_response_code($response);
    if ($status === 200 || $status === 201) {
        return;
    }

    $delays = [30, 180, 900];
    if (($status === 0 || $status === 429 || $status >= 500) && isset($delays[$attempt])) {
        wp_schedule_single_event(time() + $delays[$attempt], 'apito_crm_form_retry', [$payload, $attempt + 1]);
        return;
    }

    error_log('Apito CRM: formulário não encaminhado, HTTP ' . (int) $status . '.');
}
add_action('apito_crm_form_retry', 'apito_crm_form_deliver', 10, 2);
