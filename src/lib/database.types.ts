
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "app_settings": {
                  Row: {
                    "key": string,"updated_at": string,"value": string
                  }
                  ComputedFields: never
                  Insert: {
                    "key": string,"updated_at"?: string,"value": string
                  }
                  Update: {
                    "key"?: string,"updated_at"?: string,"value"?: string
                  }
                  Relationships: [
                    
                  ]
                },"audit_logs": {
                  Row: {
                    "action": string,"at": string,"entity": string | null,"entity_id": string | null,"id": number,"meta": NonNullable<Json>,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"at"?: string,"entity"?: string | null,"entity_id"?: string | null,"id"?: never,"meta"?: NonNullable<Json>,"user_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"at"?: string,"entity"?: string | null,"entity_id"?: string | null,"id"?: never,"meta"?: NonNullable<Json>,"user_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"client_errors": {
                  Row: {
                    "app_version": string | null,"at": string,"id": number,"message": string,"stack": string | null,"url": string | null,"user_agent": string | null,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "app_version"?: string | null,"at"?: string,"id"?: never,"message": string,"stack"?: string | null,"url"?: string | null,"user_agent"?: string | null,"user_id"?: string | null
                  }
                  Update: {
                    "app_version"?: string | null,"at"?: string,"id"?: never,"message"?: string,"stack"?: string | null,"url"?: string | null,"user_agent"?: string | null,"user_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"customer_merges": {
                  Row: {
                    "from_customer_id": string,"id": string,"into_customer_id": string,"merged_at": string,"merged_by": string | null,"snapshot": NonNullable<Json>,"undone_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "from_customer_id": string,"id"?: string,"into_customer_id": string,"merged_at"?: string,"merged_by"?: string | null,"snapshot": NonNullable<Json>,"undone_at"?: string | null
                  }
                  Update: {
                    "from_customer_id"?: string,"id"?: string,"into_customer_id"?: string,"merged_at"?: string,"merged_by"?: string | null,"snapshot"?: NonNullable<Json>,"undone_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "customer_merges_into_customer_id_fkey"
      columns: ["into_customer_id"]
isOneToOne: false
      referencedRelation: "customer_directory"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "customer_merges_into_customer_id_fkey"
      columns: ["into_customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "customer_merges_merged_by_fkey"
      columns: ["merged_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "customer_merges_merged_by_fkey"
      columns: ["merged_by"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["id"]
    }
                  ]
                },"customer_submissions": {
                  Row: {
                    "birth_date": string | null,"created_at": string,"customer_id": string | null,"email": string | null,"full_name": string,"gender": string | null,"handled_at": string | null,"handled_by": string | null,"id": string,"phone_normalized": string,"status": string,"wa_consent": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "birth_date"?: string | null,"created_at"?: string,"customer_id"?: string | null,"email"?: string | null,"full_name": string,"gender"?: string | null,"handled_at"?: string | null,"handled_by"?: string | null,"id"?: string,"phone_normalized": string,"status"?: string,"wa_consent"?: boolean
                  }
                  Update: {
                    "birth_date"?: string | null,"created_at"?: string,"customer_id"?: string | null,"email"?: string | null,"full_name"?: string,"gender"?: string | null,"handled_at"?: string | null,"handled_by"?: string | null,"id"?: string,"phone_normalized"?: string,"status"?: string,"wa_consent"?: boolean
                  }
                  Relationships: [
                    {
      foreignKeyName: "customer_submissions_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customer_directory"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "customer_submissions_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "customer_submissions_handled_by_fkey"
      columns: ["handled_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "customer_submissions_handled_by_fkey"
      columns: ["handled_by"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["id"]
    }
                  ]
                },"customers": {
                  Row: {
                    "address_text": string | null,"birth_date": string | null,"created_at": string,"display_name": string,"do_not_contact": boolean,"edited_fields": (string)[],"email": string | null,"first_seen_at": string,"gender": string | null,"has_jubelio": boolean,"has_linevu": boolean,"id": string,"notes": string | null,"phone_normalized": string | null,"phone_status": string,"updated_at": string,"wa_consent_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "address_text"?: string | null,"birth_date"?: string | null,"created_at"?: string,"display_name": string,"do_not_contact"?: boolean,"edited_fields"?: (string)[],"email"?: string | null,"first_seen_at"?: string,"gender"?: string | null,"has_jubelio"?: boolean,"has_linevu"?: boolean,"id"?: string,"notes"?: string | null,"phone_normalized"?: string | null,"phone_status"?: string,"updated_at"?: string,"wa_consent_at"?: string | null
                  }
                  Update: {
                    "address_text"?: string | null,"birth_date"?: string | null,"created_at"?: string,"display_name"?: string,"do_not_contact"?: boolean,"edited_fields"?: (string)[],"email"?: string | null,"first_seen_at"?: string,"gender"?: string | null,"has_jubelio"?: boolean,"has_linevu"?: boolean,"id"?: string,"notes"?: string | null,"phone_normalized"?: string | null,"phone_status"?: string,"updated_at"?: string,"wa_consent_at"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"erased_contacts": {
                  Row: {
                    "erased_at": string,"erased_by": string | null,"jubelio_contact_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "erased_at"?: string,"erased_by"?: string | null,"jubelio_contact_id": number
                  }
                  Update: {
                    "erased_at"?: string,"erased_by"?: string | null,"jubelio_contact_id"?: number
                  }
                  Relationships: [
                    
                  ]
                },"followup_rules": {
                  Row: {
                    "auto_create": boolean,"created_at": string,"days_after": number,"id": string,"is_active": boolean,"name": string,"product_id": string | null,"template_id": string | null,"trigger": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "auto_create"?: boolean,"created_at"?: string,"days_after": number,"id"?: string,"is_active"?: boolean,"name": string,"product_id"?: string | null,"template_id"?: string | null,"trigger"?: string,"updated_at"?: string
                  }
                  Update: {
                    "auto_create"?: boolean,"created_at"?: string,"days_after"?: number,"id"?: string,"is_active"?: boolean,"name"?: string,"product_id"?: string | null,"template_id"?: string | null,"trigger"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "followup_rules_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "followup_rules_template_id_fkey"
      columns: ["template_id"]
isOneToOne: false
      referencedRelation: "message_templates"
      referencedColumns: ["id"]
    }
                  ]
                },"followups": {
                  Row: {
                    "assigned_to": string | null,"closed_at": string | null,"created_at": string,"created_by": string | null,"customer_id": string,"followup_rule_id": string | null,"id": string,"kind": string,"message_text": string | null,"note": string | null,"outcome_note": string | null,"planned_date": string,"product_id": string | null,"product_text": string | null,"replied_at": string | null,"sent_at": string | null,"source_analysis_id": string | null,"source_order_id": string | null,"status": string,"template_id": string | null,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_to"?: string | null,"closed_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"customer_id": string,"followup_rule_id"?: string | null,"id"?: string,"kind"?: string,"message_text"?: string | null,"note"?: string | null,"outcome_note"?: string | null,"planned_date": string,"product_id"?: string | null,"product_text"?: string | null,"replied_at"?: string | null,"sent_at"?: string | null,"source_analysis_id"?: string | null,"source_order_id"?: string | null,"status"?: string,"template_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "assigned_to"?: string | null,"closed_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"customer_id"?: string,"followup_rule_id"?: string | null,"id"?: string,"kind"?: string,"message_text"?: string | null,"note"?: string | null,"outcome_note"?: string | null,"planned_date"?: string,"product_id"?: string | null,"product_text"?: string | null,"replied_at"?: string | null,"sent_at"?: string | null,"source_analysis_id"?: string | null,"source_order_id"?: string | null,"status"?: string,"template_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "followups_assigned_to_fkey"
      columns: ["assigned_to"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "followups_assigned_to_fkey"
      columns: ["assigned_to"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "followups_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "followups_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "followups_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customer_directory"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "followups_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "followups_followup_rule_id_fkey"
      columns: ["followup_rule_id"]
isOneToOne: false
      referencedRelation: "followup_rules"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "followups_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "followups_source_analysis_id_fkey"
      columns: ["source_analysis_id"]
isOneToOne: false
      referencedRelation: "skin_analyses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "followups_source_order_id_fkey"
      columns: ["source_order_id"]
isOneToOne: false
      referencedRelation: "followup_attribution"
      referencedColumns: ["order_id"]
    },{
      foreignKeyName: "followups_source_order_id_fkey"
      columns: ["source_order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "followups_template_id_fkey"
      columns: ["template_id"]
isOneToOne: false
      referencedRelation: "message_templates"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "followups_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "followups_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["id"]
    }
                  ]
                },"jubelio_contacts": {
                  Row: {
                    "address_text": string | null,"birth_date": string | null,"category": string | null,"customer_id": string | null,"details_synced_at": string | null,"email": string | null,"gender": string | null,"id": string,"is_loyalty_member": boolean | null,"jubelio_contact_id": number,"name": string,"phone_normalized": string | null,"phone_raw": string | null,"phone_status": string,"registered_at": string | null,"source_channel": string | null,"synced_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address_text"?: string | null,"birth_date"?: string | null,"category"?: string | null,"customer_id"?: string | null,"details_synced_at"?: string | null,"email"?: string | null,"gender"?: string | null,"id"?: string,"is_loyalty_member"?: boolean | null,"jubelio_contact_id": number,"name": string,"phone_normalized"?: string | null,"phone_raw"?: string | null,"phone_status"?: string,"registered_at"?: string | null,"source_channel"?: string | null,"synced_at"?: string
                  }
                  Update: {
                    "address_text"?: string | null,"birth_date"?: string | null,"category"?: string | null,"customer_id"?: string | null,"details_synced_at"?: string | null,"email"?: string | null,"gender"?: string | null,"id"?: string,"is_loyalty_member"?: boolean | null,"jubelio_contact_id"?: number,"name"?: string,"phone_normalized"?: string | null,"phone_raw"?: string | null,"phone_status"?: string,"registered_at"?: string | null,"source_channel"?: string | null,"synced_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "jubelio_contacts_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customer_directory"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "jubelio_contacts_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    }
                  ]
                },"jubelio_salesmen": {
                  Row: {
                    "first_seen_at": string,"last_seen_at": string,"name": string,"profile_id": string | null,"salesman_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "first_seen_at"?: string,"last_seen_at"?: string,"name": string,"profile_id"?: string | null,"salesman_id": number
                  }
                  Update: {
                    "first_seen_at"?: string,"last_seen_at"?: string,"name"?: string,"profile_id"?: string | null,"salesman_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "jubelio_salesmen_profile_id_fkey"
      columns: ["profile_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "jubelio_salesmen_profile_id_fkey"
      columns: ["profile_id"]
isOneToOne: true
      referencedRelation: "staff_directory"
      referencedColumns: ["id"]
    }
                  ]
                },"match_reviews": {
                  Row: {
                    "analysis_id": string,"candidate_customer_id": string | null,"created_at": string,"id": string,"reason": string,"reviewed_at": string | null,"reviewed_by": string | null,"score": number | null,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"candidate_customer_id"?: string | null,"created_at"?: string,"id"?: string,"reason": string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"score"?: number | null,"status"?: string
                  }
                  Update: {
                    "analysis_id"?: string,"candidate_customer_id"?: string | null,"created_at"?: string,"id"?: string,"reason"?: string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"score"?: number | null,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "match_reviews_analysis_id_fkey"
      columns: ["analysis_id"]
isOneToOne: false
      referencedRelation: "skin_analyses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "match_reviews_candidate_customer_id_fkey"
      columns: ["candidate_customer_id"]
isOneToOne: false
      referencedRelation: "customer_directory"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "match_reviews_candidate_customer_id_fkey"
      columns: ["candidate_customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "match_reviews_reviewed_by_fkey"
      columns: ["reviewed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "match_reviews_reviewed_by_fkey"
      columns: ["reviewed_by"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["id"]
    }
                  ]
                },"message_templates": {
                  Row: {
                    "body": string,"created_at": string,"id": string,"is_active": boolean,"name": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"name": string,"updated_at"?: string
                  }
                  Update: {
                    "body"?: string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"name"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"notification_state": {
                  Row: {
                    "seen_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "seen_at"?: string,"user_id": string
                  }
                  Update: {
                    "seen_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notification_state_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notification_state_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "staff_directory"
      referencedColumns: ["id"]
    }
                  ]
                },"order_items": {
                  Row: {
                    "id": string,"is_free_gift": boolean,"jubelio_detail_id": number | null,"order_id": string,"product_id": string | null,"product_name": string,"promotion_name": string | null,"qty": number,"sku": string | null,"unit_price": number
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"is_free_gift"?: boolean,"jubelio_detail_id"?: number | null,"order_id": string,"product_id"?: string | null,"product_name": string,"promotion_name"?: string | null,"qty": number,"sku"?: string | null,"unit_price"?: number
                  }
                  Update: {
                    "id"?: string,"is_free_gift"?: boolean,"jubelio_detail_id"?: number | null,"order_id"?: string,"product_id"?: string | null,"product_name"?: string,"promotion_name"?: string | null,"qty"?: number,"sku"?: string | null,"unit_price"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "order_items_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "followup_attribution"
      referencedColumns: ["order_id"]
    },{
      foreignKeyName: "order_items_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_items_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    }
                  ]
                },"orders": {
                  Row: {
                    "cashier": string | null,"channel": string,"customer_id": string | null,"detail_version": number,"discount_total": number,"grand_total": number,"id": string,"is_paid": boolean,"is_shipped": boolean,"jubelio_contact_id": number | null,"jubelio_order_id": number,"last_modified_at": string | null,"location_name": string | null,"order_no": string,"ordered_at": string,"payment_methods": (string)[],"points_gained": number,"salesman_id": number | null,"salesman_name": string | null,"status": string,"synced_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cashier"?: string | null,"channel": string,"customer_id"?: string | null,"detail_version"?: number,"discount_total"?: number,"grand_total"?: number,"id"?: string,"is_paid"?: boolean,"is_shipped"?: boolean,"jubelio_contact_id"?: number | null,"jubelio_order_id": number,"last_modified_at"?: string | null,"location_name"?: string | null,"order_no": string,"ordered_at": string,"payment_methods"?: (string)[],"points_gained"?: number,"salesman_id"?: number | null,"salesman_name"?: string | null,"status": string,"synced_at"?: string
                  }
                  Update: {
                    "cashier"?: string | null,"channel"?: string,"customer_id"?: string | null,"detail_version"?: number,"discount_total"?: number,"grand_total"?: number,"id"?: string,"is_paid"?: boolean,"is_shipped"?: boolean,"jubelio_contact_id"?: number | null,"jubelio_order_id"?: number,"last_modified_at"?: string | null,"location_name"?: string | null,"order_no"?: string,"ordered_at"?: string,"payment_methods"?: (string)[],"points_gained"?: number,"salesman_id"?: number | null,"salesman_name"?: string | null,"status"?: string,"synced_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "orders_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customer_directory"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    }
                  ]
                },"product_rules": {
                  Row: {
                    "created_at": string,"grades": (string)[],"id": string,"is_active": boolean,"kind": string,"max_value": number | null,"metric": string | null,"note": string | null,"priority": number,"product_id": string,"skin_type": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"grades"?: (string)[],"id"?: string,"is_active"?: boolean,"kind": string,"max_value"?: number | null,"metric"?: string | null,"note"?: string | null,"priority"?: number,"product_id": string,"skin_type"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"grades"?: (string)[],"id"?: string,"is_active"?: boolean,"kind"?: string,"max_value"?: number | null,"metric"?: string | null,"note"?: string | null,"priority"?: number,"product_id"?: string,"skin_type"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "product_rules_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    }
                  ]
                },"products": {
                  Row: {
                    "id": string,"is_active": boolean,"jubelio_item_id": number,"name": string,"sku": string | null,"synced_at": string,"usage_note": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"is_active"?: boolean,"jubelio_item_id": number,"name": string,"sku"?: string | null,"synced_at"?: string,"usage_note"?: string | null
                  }
                  Update: {
                    "id"?: string,"is_active"?: boolean,"jubelio_item_id"?: number,"name"?: string,"sku"?: string | null,"synced_at"?: string,"usage_note"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"profiles": {
                  Row: {
                    "created_at": string,"full_name": string,"id": string,"is_active": boolean,"role": string,"updated_at": string,"username": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"full_name"?: string,"id": string,"is_active"?: boolean,"role"?: string,"updated_at"?: string,"username": string
                  }
                  Update: {
                    "created_at"?: string,"full_name"?: string,"id"?: string,"is_active"?: boolean,"role"?: string,"updated_at"?: string,"username"?: string
                  }
                  Relationships: [
                    
                  ]
                },"skin_analyses": {
                  Row: {
                    "acne_level": number | null,"consent_at": string | null,"consent_confirmed": boolean,"created_at": string,"customer_id": string | null,"dark_circle_level": number | null,"file_hash": string,"id": string,"linevu_birth_date": string | null,"linevu_gender": string | null,"linevu_name": string,"link_status": string,"measured_at": string,"moisture_t_zone": number | null,"moisture_total": number | null,"moisture_u_zone": number | null,"phone_normalized": string | null,"redness_level": number | null,"skin_age": number | null,"skin_tone_level": number | null,"skin_type": string | null,"status": string,"updated_at": string,"uploaded_by": string | null,"verified_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "acne_level"?: number | null,"consent_at"?: string | null,"consent_confirmed"?: boolean,"created_at"?: string,"customer_id"?: string | null,"dark_circle_level"?: number | null,"file_hash": string,"id"?: string,"linevu_birth_date"?: string | null,"linevu_gender"?: string | null,"linevu_name": string,"link_status"?: string,"measured_at": string,"moisture_t_zone"?: number | null,"moisture_total"?: number | null,"moisture_u_zone"?: number | null,"phone_normalized"?: string | null,"redness_level"?: number | null,"skin_age"?: number | null,"skin_tone_level"?: number | null,"skin_type"?: string | null,"status"?: string,"updated_at"?: string,"uploaded_by"?: string | null,"verified_by"?: string | null
                  }
                  Update: {
                    "acne_level"?: number | null,"consent_at"?: string | null,"consent_confirmed"?: boolean,"created_at"?: string,"customer_id"?: string | null,"dark_circle_level"?: number | null,"file_hash"?: string,"id"?: string,"linevu_birth_date"?: string | null,"linevu_gender"?: string | null,"linevu_name"?: string,"link_status"?: string,"measured_at"?: string,"moisture_t_zone"?: number | null,"moisture_total"?: number | null,"moisture_u_zone"?: number | null,"phone_normalized"?: string | null,"redness_level"?: number | null,"skin_age"?: number | null,"skin_tone_level"?: number | null,"skin_type"?: string | null,"status"?: string,"updated_at"?: string,"uploaded_by"?: string | null,"verified_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "skin_analyses_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customer_directory"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "skin_analyses_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "skin_analyses_uploaded_by_fkey"
      columns: ["uploaded_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "skin_analyses_uploaded_by_fkey"
      columns: ["uploaded_by"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "skin_analyses_verified_by_fkey"
      columns: ["verified_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "skin_analyses_verified_by_fkey"
      columns: ["verified_by"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["id"]
    }
                  ]
                },"skin_metric_zones": {
                  Row: {
                    "age_group_value": number | null,"analysis_id": string,"metric": string,"skin_tone_index": number | null,"value": number | null,"zone_code": string
                  }
                  ComputedFields: never
                  Insert: {
                    "age_group_value"?: number | null,"analysis_id": string,"metric": string,"skin_tone_index"?: number | null,"value"?: number | null,"zone_code": string
                  }
                  Update: {
                    "age_group_value"?: number | null,"analysis_id"?: string,"metric"?: string,"skin_tone_index"?: number | null,"value"?: number | null,"zone_code"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "skin_metric_zones_analysis_id_metric_fkey"
      columns: ["analysis_id","metric"]
isOneToOne: false
      referencedRelation: "skin_metrics"
      referencedColumns: ["analysis_id","metric"]
    }
                  ]
                },"skin_metrics": {
                  Row: {
                    "age_group_avg": number | null,"analysis_id": string,"avg_value": number | null,"grade": string | null,"level": number | null,"metric": string,"photo_path": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "age_group_avg"?: number | null,"analysis_id": string,"avg_value"?: number | null,"grade"?: string | null,"level"?: number | null,"metric": string,"photo_path"?: string | null
                  }
                  Update: {
                    "age_group_avg"?: number | null,"analysis_id"?: string,"avg_value"?: number | null,"grade"?: string | null,"level"?: number | null,"metric"?: string,"photo_path"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "skin_metrics_analysis_id_fkey"
      columns: ["analysis_id"]
isOneToOne: false
      referencedRelation: "skin_analyses"
      referencedColumns: ["id"]
    }
                  ]
                },"sync_cursors": {
                  Row: {
                    "last_modified_at": string | null,"source": string,"state": NonNullable<Json>,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "last_modified_at"?: string | null,"source": string,"state"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Update: {
                    "last_modified_at"?: string | null,"source"?: string,"state"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"sync_runs": {
                  Row: {
                    "error_text": string | null,"finished_at": string | null,"heartbeat_at": string | null,"id": string,"requested_by": string | null,"started_at": string,"stats": NonNullable<Json>,"status": string,"trigger": string
                  }
                  ComputedFields: never
                  Insert: {
                    "error_text"?: string | null,"finished_at"?: string | null,"heartbeat_at"?: string | null,"id"?: string,"requested_by"?: string | null,"started_at"?: string,"stats"?: NonNullable<Json>,"status"?: string,"trigger": string
                  }
                  Update: {
                    "error_text"?: string | null,"finished_at"?: string | null,"heartbeat_at"?: string | null,"id"?: string,"requested_by"?: string | null,"started_at"?: string,"stats"?: NonNullable<Json>,"status"?: string,"trigger"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sync_runs_requested_by_fkey"
      columns: ["requested_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sync_runs_requested_by_fkey"
      columns: ["requested_by"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["id"]
    }
                  ]
                },"task_dismissals": {
                  Row: {
                    "created_at": string,"customer_id": string,"dismissed_by": string | null,"id": string,"kind": string,"ref": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"customer_id": string,"dismissed_by"?: string | null,"id"?: string,"kind": string,"ref": string
                  }
                  Update: {
                    "created_at"?: string,"customer_id"?: string,"dismissed_by"?: string | null,"id"?: string,"kind"?: string,"ref"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "task_dismissals_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customer_directory"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "task_dismissals_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "task_dismissals_dismissed_by_fkey"
      columns: ["dismissed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "task_dismissals_dismissed_by_fkey"
      columns: ["dismissed_by"]
isOneToOne: false
      referencedRelation: "staff_directory"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "customer_directory": {
                  Row: {
                    "birth_date": string | null,"created_at": string,"display_name": string,"do_not_contact": boolean,"first_seen_at": string,"gender": string | null,"has_jubelio": boolean,"has_linevu": boolean,"id": string,"phone": string | null,"phone_status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                           "birth_date"?: string | null,"created_at"?: string | null,"display_name"?: string | null,"do_not_contact"?: boolean | null,"first_seen_at"?: string | null,"gender"?: string | null,"has_jubelio"?: boolean | null,"has_linevu"?: boolean | null,"id"?: string | null,"phone"?: never,"phone_status"?: string | null,"updated_at"?: string | null
                         }
                        Update: {
                           "birth_date"?: string | null,"created_at"?: string | null,"display_name"?: string | null,"do_not_contact"?: boolean | null,"first_seen_at"?: string | null,"gender"?: string | null,"has_jubelio"?: boolean | null,"has_linevu"?: boolean | null,"id"?: string | null,"phone"?: never,"phone_status"?: string | null,"updated_at"?: string | null
                         }
                        Relationships: [
                    
                  ]
                },"followup_attribution": {
                  Row: {
                    "channel": string,"followup_id": string,"grand_total": number,"order_id": string,"ordered_at": string,"product_match": boolean | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                },"staff_directory": {
                  Row: {
                    "full_name": string,"id": string,"is_active": boolean,"role": string,"username": string
                  }
                  ComputedFields: never
                  Insert: {
                           "full_name"?: string | null,"id"?: string | null,"is_active"?: boolean | null,"role"?: string | null,"username"?: string | null
                         }
                        Update: {
                           "full_name"?: string | null,"id"?: string | null,"is_active"?: boolean | null,"role"?: string | null,"username"?: string | null
                         }
                        Relationships: [
                    
                  ]
                }
          }
          Functions: {
            "_link_skin_analysis":
{ Args: { "p_analysis_id": string,"p_link": Json }; Returns: string
                           },
"can_read":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"cancel_ho_auto_followups":
{ Args: { "p_customer"?: string }; Returns: number
                           },
"create_auto_followups":
{ Args: { "p_max_age"?: string,"p_order_id": string }; Returns: number
                           },
"customer_detail":
{ Args: { "p_id": string }; Returns: Json
                           },
"customer_rfm":
{ Args: Record<PropertyKey, never>; Returns: {
              "customer_id": string,"first_at": string,"last_at": string,"orders_12m": number,"segment": string,"spend_12m": number
            }[]
                           },
"customer_search":
{ Args: { "p_channel"?: string,"p_complete"?: boolean,"p_has_skin"?: boolean,"p_last_from"?: string,"p_last_to"?: string,"p_limit"?: number,"p_max_spend"?: number,"p_member"?: boolean,"p_min_spend"?: number,"p_offset"?: number,"p_q"?: string,"p_rfm"?: string,"p_salesman"?: number,"p_segment"?: string,"p_skin_type"?: string,"p_sort"?: string,"p_source"?: string }; Returns: {
              "channels": (string)[],"data_complete": boolean,"display_name": string,"do_not_contact": boolean,"followup_overdue": boolean,"has_jubelio": boolean,"has_linevu": boolean,"id": string,"is_store": boolean,"last_order_at": string,"last_salesman": string,"last_skin_at": string,"member_since": string,"next_followup": string,"order_count": number,"phone": string,"phone_status": string,"rfm_segment": string,"skin_type": string,"total_count": number,"total_spend": number
            }[]
                           },
"customer_timeline":
{ Args: { "p_id": string,"p_limit"?: number }; Returns: Json
                           },
"dashboard_stats":
{ Args: { "p_days"?: number,"p_months"?: number }; Returns: Json
                           },
"data_quality":
{ Args: { "p_limit"?: number }; Returns: Json
                           },
"delete_skin_analysis":
{ Args: { "p_id": string }; Returns: (string)[]
                           },
"erase_customer":
{ Args: { "p_id": string }; Returns: Json
                           },
"find_customer_by_phone":
{ Args: { "p_phone": string }; Returns: Json
                           },
"focus_channels":
{ Args: Record<PropertyKey, never>; Returns: (string)[]
                           },
"followup_activity":
{ Args: { "p_from": string,"p_to": string }; Returns: Json
                           },
"followup_conversion":
{ Args: { "p_days"?: number }; Returns: Json
                           },
"handle_submission":
{ Args: { "p_id": string,"p_status": string }; Returns: undefined
                           },
"ho_customer_ids":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"is_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_staff":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_super_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_supervisor":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"link_skin_analysis":
{ Args: { "p_analysis_id": string,"p_link": Json }; Returns: string
                           },
"list_id":
{ Args: { "a": (string)[] }; Returns: string
                           },
"log_export":
{ Args: { "p_filters": Json,"p_rows": number }; Returns: undefined
                           },
"log_login":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"log_sales_export":
{ Args: { "p_from": string,"p_orders": number,"p_to": string }; Returns: undefined
                           },
"mark_notifications_seen":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"mask_phone":
{ Args: { "p": string }; Returns: string
                           },
"merge_customers":
{ Args: { "p_from": string,"p_into": string }; Returns: Json
                           },
"my_notifications":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"my_role":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"nav_counts":
{ Args: { "p_mine"?: boolean }; Returns: Json
                           },
"qr_form_token":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"reject_skin_candidate":
{ Args: { "p_analysis_id": string,"p_customer_id": string,"p_score"?: number }; Returns: undefined
                           },
"render_message":
{ Args: { "p_body": string,"p_name": string,"p_product": string,"p_usage": string }; Returns: string
                           },
"rfm_summary":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"rotate_qr_form_token":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"sales_export":
{ Args: { "p_from": string,"p_to": string }; Returns: Json
                           },
"salesman_summary":
{ Args: Record<PropertyKey, never>; Returns: {
              "last_at": string,"orders": number,"salesman_id": number
            }[]
                           },
"save_skin_analysis":
{ Args: { "p": Json }; Returns: Json
                           },
"security_report":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"skin_analysis_list":
{ Args: { "p_limit"?: number,"p_offset"?: number,"p_q"?: string }; Returns: Json
                           },
"skin_match_candidates":
{ Args: { "p_analysis_id"?: string,"p_name": string,"p_phone"?: string }; Returns: {
              "customer_id": string,"display_name": string,"has_jubelio": boolean,"has_linevu": boolean,"last_order_at": string,"order_count": number,"phone": string,"phone_status": string,"reason": string,"score": number,"strength": string
            }[]
                           },
"skin_photo_usage":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"storage_stats":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"store_customer_ids":
{ Args: Record<PropertyKey, never>; Returns: {
              "customer_id": string
            }[]
                           },
"store_stats":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"submit_customer_form":
{ Args: { "p_birth_date"?: string,"p_consent"?: boolean,"p_email"?: string,"p_gender"?: string,"p_name": string,"p_phone": string,"p_token": string,"p_website"?: string }; Returns: Json
                           },
"sync_contact_details":
{ Args: { "rows": Json }; Returns: Json
                           },
"sync_contacts_needing_details":
{ Args: { "p_limit": number,"p_max"?: number,"p_min"?: number }; Returns: number[]
                           },
"sync_missing_contacts":
{ Args: { "p_exclude"?: (number)[],"p_limit": number,"p_max"?: number,"p_min"?: number }; Returns: number[]
                           },
"sync_upsert_contacts":
{ Args: { "rows": Json }; Returns: Json
                           },
"sync_upsert_orders":
{ Args: { "rows": Json }; Returns: Json
                           },
"sync_upsert_products":
{ Args: { "rows": Json }; Returns: Json
                           },
"tasks_today":
{ Args: { "p_days"?: number,"p_mine"?: boolean }; Returns: Json
                           },
"unmerge_customers":
{ Args: { "p_merge_id": string }; Returns: string
                           },
"update_customer_profile":
{ Args: { "p": Json,"p_id": string }; Returns: Json
                           },
"wib_today":
{ Args: Record<PropertyKey, never>; Returns: string
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            
          }
        }
} as const
