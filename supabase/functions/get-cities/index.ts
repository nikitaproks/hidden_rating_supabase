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
        const countryId = url.searchParams.get('country_id');
        const search = url.searchParams.get('search');

        let query = supabase
            .from('cities')
            .select('*, country:countries(*)');

        if (countryId) {
            query = query.eq('country_id', countryId);
        }

        if (search) {
            query = query.ilike('name', `%${search}%`);
        }

        const { data, error } = await query.order('name', { ascending: true });

        if (error) throw error;

        return new Response(JSON.stringify({ data: data || [] }), {
            status: 200,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });

    } catch (error) {
        console.error(error);
        return new Response(JSON.stringify({ error: "Server Error" }), { status: 500, headers: corsHeaders });
    }
});
