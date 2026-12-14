import { createClient } from '@supabase/supabase-js';

const supabaseUrl = 'https://guscsqgsdivwcfngqsuv.supabase.co';
const supabasePublishableKey = 'sb_publishable_uEfZqoCKVZja5MlAFI8Erg_wJ9cIOg0';

export const supabase = createClient(supabaseUrl, supabasePublishableKey);
