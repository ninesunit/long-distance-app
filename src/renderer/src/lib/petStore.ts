import { supabase } from './supabaseClient';
import { getCoupleKey } from './coupleKey';

export type PetGender = 'male' | 'female';

interface PetData {
  pet_name: string;
  pet_gender: PetGender;
  accessory: string | null;
}

export async function fetchPetData(userId: string, partnerId: string): Promise<PetData> {
  const coupleKey = getCoupleKey(userId, partnerId);
  const { data } = await supabase
    .from('pets')
    .select('pet_name, pet_gender, accessory')
    .eq('couple_key', coupleKey)
    .maybeSingle();

  return {
    pet_name: data?.pet_name ?? 'Kitty',
    pet_gender: (data?.pet_gender as PetGender) ?? 'male',
    accessory: (data?.accessory as string | null) ?? null,
  };
}

// Kept for backward compatibility with any existing callers
export async function fetchPetName(userId: string, partnerId: string): Promise<string> {
  const data = await fetchPetData(userId, partnerId);
  return data.pet_name;
}

export async function setPetName(userId: string, partnerId: string, name: string): Promise<void> {
  const coupleKey = getCoupleKey(userId, partnerId);
  await supabase
    .from('pets')
    .upsert({ couple_key: coupleKey, pet_name: name, updated_at: new Date().toISOString() }, { onConflict: 'couple_key' });
  window.api.notifyAuthChanged();
}

export async function setPetGender(userId: string, partnerId: string, gender: PetGender): Promise<void> {
  const coupleKey = getCoupleKey(userId, partnerId);
  await supabase
    .from('pets')
    .upsert({ couple_key: coupleKey, pet_gender: gender, updated_at: new Date().toISOString() }, { onConflict: 'couple_key' });
  window.api.notifyAuthChanged();
}

// Wardrobe: persisted once per change (low-frequency) + broadcast for live sync.
// No app reload — the overlay picks it up via the wardrobe broadcast.
export async function setPetAccessory(userId: string, partnerId: string, accessory: string | null): Promise<void> {
  const coupleKey = getCoupleKey(userId, partnerId);
  await supabase
    .from('pets')
    .upsert({ couple_key: coupleKey, accessory, updated_at: new Date().toISOString() }, { onConflict: 'couple_key' });
}