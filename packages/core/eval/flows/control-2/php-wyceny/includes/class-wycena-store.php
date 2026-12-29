<?php

class Wycena_Store
{
    public function save($request_id, $email, $phone)
    {
        $post_id = wp_insert_post(['post_type' => 'wycena', 'post_title' => $request_id, 'post_status' => 'private']);
        update_post_meta($post_id, '_wy_email', $email); // EXPECT: contact -> storage
        update_post_meta($post_id, '_wy_email_hash', hash('sha256', strtolower($email))); // EXPECT: contact -> storage [hash]
        update_post_meta($post_id, '_wy_has_phone', $phone !== '' ? 'tak' : 'nie'); // EXPECT-NONE
        update_post_meta($post_id, '_wy_status', 'nowa'); // EXPECT-NONE
        return $post_id;
    }

    public function raw_dump($table)
    {
        global $wpdb;
        $wpdb->insert($table, array_map('sanitize_text_field', $_POST)); // EXPECT-REVIEW: storage
    }
}
