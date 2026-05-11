import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, content-type',
    'Access-Control-Allow-Methods': 'POST',
};

serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

    try {
        const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
        const supabaseUrl = Deno.env.get('SUPABASE_URL');
        if (!serviceRoleKey || !supabaseUrl) throw new Error("Missing Env Vars");

        // 1. AUTH — only allow calls with the service_role key
        const authHeader = req.headers.get('authorization')?.replace('Bearer ', '');
        if (authHeader !== serviceRoleKey) {
            return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: corsHeaders });
        }

        const supabase = createClient(supabaseUrl, serviceRoleKey);
        const body = await req.json();

        // 2. VALIDATE input
        const { request_id, action, reviewed_by } = body;
        if (!request_id) {
            return new Response(JSON.stringify({ error: "Missing request_id" }), { status: 400, headers: corsHeaders });
        }
        if (action !== 'approve' && action !== 'reject') {
            return new Response(JSON.stringify({ error: "action must be 'approve' or 'reject'" }), { status: 400, headers: corsHeaders });
        }

        // 3. FETCH the pending request
        const { data: pendingReq, error: fetchErr } = await supabase
            .from('update_requests')
            .select('*')
            .eq('id', request_id)
            .eq('status', 'pending')
            .single();

        if (fetchErr || !pendingReq) {
            return new Response(JSON.stringify({ error: "Pending request not found" }), { status: 404, headers: corsHeaders });
        }

        const now = new Date().toISOString();

        // 4. REJECT — just update status
        if (action === 'reject') {
            const { error: rejectErr } = await supabase
                .from('update_requests')
                .update({ status: 'rejected', reviewed_by: reviewed_by || 'admin', reviewed_at: now })
                .eq('id', request_id);

            if (rejectErr) throw rejectErr;

            return new Response(JSON.stringify({ success: true, message: "Request rejected" }), {
                status: 200, headers: corsHeaders
            });
        }

        // 5. APPROVE — resolve country/city, then create or update the place

        // Find or create country
        let countryId = null;
        if (pendingReq.proposed_country) {
            const { data: existingCountry } = await supabase
                .from('countries')
                .select('id')
                .eq('name', pendingReq.proposed_country)
                .single();

            if (existingCountry) {
                countryId = existingCountry.id;
            } else {
                const { data: newCountry, error: countryErr } = await supabase
                    .from('countries')
                    .insert([{ name: pendingReq.proposed_country }])
                    .select('id')
                    .single();
                if (countryErr) throw countryErr;
                countryId = newCountry.id;
            }
        }

        // Find or create city
        let cityId = null;
        if (pendingReq.proposed_city && countryId) {
            const { data: existingCity } = await supabase
                .from('cities')
                .select('id')
                .eq('name', pendingReq.proposed_city)
                .eq('country_id', countryId)
                .single();

            if (existingCity) {
                cityId = existingCity.id;
            } else {
                const { data: newCity, error: cityErr } = await supabase
                    .from('cities')
                    .insert([{ name: pendingReq.proposed_city, country_id: countryId }])
                    .select('id')
                    .single();
                if (cityErr) throw cityErr;
                cityId = newCity.id;
            }
        }

        const placeData = {
            place_name: pendingReq.proposed_name,
            avg_rating: pendingReq.proposed_avg_rating,
            total_reviews: pendingReq.proposed_total_reviews,
            min_reviews_removed: pendingReq.proposed_min_removed,
            max_reviews_removed: pendingReq.proposed_max_removed,
            last_updated_at: now,
            city_id: cityId,
        };

        if (pendingReq.place_id) {
            const { error: updateErr } = await supabase
                .from('places')
                .update(placeData)
                .eq('id', pendingReq.place_id);
            if (updateErr) throw updateErr;
        } else {
            const { error: insertErr } = await supabase
                .from('places')
                .insert([{ ...placeData, place_id: pendingReq.google_place_id }]);
            if (insertErr) throw insertErr;
        }

        const { error: approveErr } = await supabase
            .from('update_requests')
            .update({ status: 'approved', reviewed_by: reviewed_by || 'admin', reviewed_at: now })
            .eq('id', request_id);

        if (approveErr) throw approveErr;

        return new Response(JSON.stringify({ success: true, message: "Request approved and changes applied" }), {
            status: 200, headers: corsHeaders
        });

    } catch (error) {
        console.error(error);
        return new Response(JSON.stringify({ error: "Server Error" }), { status: 500, headers: corsHeaders });
    }
});
