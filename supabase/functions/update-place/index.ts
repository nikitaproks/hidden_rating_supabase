import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, content-type, x-fingerprint',
    'Access-Control-Allow-Methods': 'POST',
};

serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

    try {
        const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
        const supabaseUrl = Deno.env.get('SUPABASE_URL');
        if (!serviceRoleKey || !supabaseUrl) throw new Error("Missing Env Vars");

        const supabase = createClient(supabaseUrl, serviceRoleKey);

        const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
        const fingerprint = req.headers.get('x-fingerprint');
        const body = await req.json();

        // 1. HONEYPOT
        if (body._secret_honey_pot !== "LUMO_EXTENSION_SECRET_2025") {
            return new Response(JSON.stringify({ error: "Invalid source" }), { status: 403, headers: corsHeaders });
        }

        // 2. VALIDATION
        if (!body.place_id || !body.place_name || !body.country || !body.city) {
            return new Response(JSON.stringify({ error: "Missing place_id, name, country or city" }), { status: 400, headers: corsHeaders });
        }

        const rating = parseFloat(body.avg_rating);
        if (isNaN(rating) || rating < 1 || rating > 5) {
            return new Response(JSON.stringify({ error: "Rating must be 1-5" }), { status: 400, headers: corsHeaders });
        }

        const minRem = parseInt(body.min_reviews_removed);
        const maxRem = parseInt(body.max_reviews_removed);
        if (isNaN(minRem) || isNaN(maxRem) || minRem < 0 || maxRem < 0 || minRem > maxRem) {
            return new Response(JSON.stringify({ error: "Invalid reviews_removed range" }), { status: 400, headers: corsHeaders });
        }

        // 3. RATE LIMITING (30 per minute per IP)
        const oneMinuteAgo = new Date(Date.now() - 60 * 1000).toISOString();
        const { count } = await supabase
            .from('update_requests')
            .select('*', { count: 'exact', head: true })
            .eq('client_ip', clientIp)
            .gte('created_at', oneMinuteAgo);

        if (count && count >= 30) {
            return new Response(JSON.stringify({
                error: "Rate limit exceeded (30/min). Try again later.",
                retry_after: 60
            }), { status: 429, headers: corsHeaders });
        }

        // 4. CHECK IF PLACE EXISTS
        const { data: existingPlace, error: fetchErr } = await supabase
            .from('places')
            .select('*')
            .eq('place_id', body.place_id)
            .single();

        if (fetchErr && fetchErr.code !== 'PGRST116') throw fetchErr;

        // Skip if data is identical to current place
        if (existingPlace) {
            if (
                existingPlace.place_name === body.place_name &&
                parseFloat(existingPlace.avg_rating) === rating &&
                existingPlace.total_reviews === body.total_reviews &&
                existingPlace.min_reviews_removed === minRem &&
                existingPlace.max_reviews_removed === maxRem
            ) {
                return new Response(JSON.stringify({
                    success: true,
                    message: "No changes detected",
                    status: "unchanged"
                }), { status: 200, headers: corsHeaders });
            }
        }

        // 5. LOG THE REQUEST (place is only created on admin approval)
        const { error: logErr } = await supabase
            .from('update_requests')
            .insert([{
                place_id: existingPlace?.id || null,
                google_place_id: body.place_id,
                proposed_name: body.place_name,
                proposed_avg_rating: rating,
                proposed_total_reviews: body.total_reviews,
                proposed_min_removed: minRem,
                proposed_max_removed: maxRem,
                proposed_country: body.country,
                proposed_city: body.city,
                client_ip: clientIp,
                fingerprint_hash: fingerprint,
                status: 'pending'
            }]);

        if (logErr) throw logErr;

        return new Response(JSON.stringify({
            success: true,
            message: existingPlace ? "Update request submitted!" : "New place submitted for review!",
            status: "pending"
        }), { status: 200, headers: corsHeaders });

    } catch (error) {
        console.error(error);
        return new Response(JSON.stringify({ error: "Server Error" }), { status: 500, headers: corsHeaders });
    }
});
