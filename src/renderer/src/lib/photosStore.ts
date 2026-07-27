import { supabase } from './supabaseClient';
import { getCoupleKey } from './coupleKey';

// The photobooth gallery is SHARED between partners: photos live in a couple-
// keyed table so a snap saved on one machine shows up on the other. Images are
// small compressed JPEG data URLs (a couple hundred px), well within a text
// column, so we skip Storage buckets and keep it consistent with pins/notes.
export interface Photo {
  id: string;
  couple_key: string;
  data_url: string;
  created_by: string;
  created_at: string;
}

export async function fetchPhotos(userId: string, partnerId: string): Promise<Photo[]> {
  const coupleKey = getCoupleKey(userId, partnerId);
  const { data, error } = await supabase
    .from('photos')
    .select('*')
    .eq('couple_key', coupleKey)
    .order('created_at', { ascending: false });
  if (error) {
    console.error('Failed to fetch photos:', error.message);
    return [];
  }
  return (data as Photo[]) ?? [];
}

export async function addPhoto(userId: string, partnerId: string, dataUrl: string): Promise<Photo | null> {
  const coupleKey = getCoupleKey(userId, partnerId);
  const { data, error } = await supabase
    .from('photos')
    .insert({ couple_key: coupleKey, data_url: dataUrl, created_by: userId })
    .select()
    .single();
  if (error) {
    console.error('Failed to add photo:', error.message);
    return null;
  }
  return data as Photo;
}

export async function deletePhoto(id: string): Promise<boolean> {
  const { error } = await supabase.from('photos').delete().eq('id', id);
  if (error) {
    console.error('Failed to delete photo:', error.message);
    return false;
  }
  return true;
}
