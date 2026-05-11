import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, content-type',
    'Access-Control-Allow-Methods': 'GET',
};

serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

    try {
        const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
        const supabaseUrl = Deno.env.get('SUPABASE_URL');
        if (!serviceRoleKey || !supabaseUrl) throw new Error("Missing Env Vars");

        const supabase = createClient(supabaseUrl, serviceRoleKey);

        const url = new URL(req.url);
        const page = Math.max(1, parseInt(url.searchParams.get('page') || '1'));
        const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get('limit') || '20')));
        const search = url.searchParams.get('search') || '';
        const from = (page - 1) * limit;
        const to = from + limit - 1;

        let query = supabase
            .from('places')
            .select('*, city:cities(name, country:countries(name))', { count: 'exact' });

        if (search) {
            query = query.or(`place_name.ilike.%${search}%,cities.name.ilike.%${search}%,cities.countries.name.ilike.%${search}%`);
        }

        const { data, count, error } = await query
            .order('last_updated_at', { ascending: false })
            .range(from, to);

        if (error && error.code === 'PGRST103') {
            // Out of bounds range — return empty page
            return new Response(JSON.stringify({
                data: [],
                page,
                limit,
                total: 0,
                total_pages: 0,
            }), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
        }

        if (error) throw error;

        return new Response(JSON.stringify({
            data: data || [],
            page,
            limit,
            total: count,
            total_pages: Math.ceil((count || 0) / limit),
        }), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

    } catch (error) {
        console.error(error);
        return new Response(JSON.stringify({ error: "Server Error" }), { status: 500, headers: corsHeaders });
    }
});
