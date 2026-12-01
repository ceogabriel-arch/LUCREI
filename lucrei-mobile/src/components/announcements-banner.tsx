import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Linking, ScrollView, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { Text } from '@/components/text';
import { GlassCard } from '@/components/glass-card';
import { type Announcement, getAnnouncements } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAppTheme } from '@/lib/theme';

// Carrossel de avisos (atualizações, eventos, blog) no topo da Início -
// cadastrado pelo fundador em /admin (ver AnnouncementForm lá), sem precisar
// de deploy pra cada novo aviso.
export function AnnouncementsBanner() {
  const { state } = useAuth();
  const { colors: Colors } = useAppTheme();
  const token = state.status === 'authenticated' ? state.token : null;
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (!token) return;
    getAnnouncements(token)
      .then(setAnnouncements)
      .catch(() => setAnnouncements([]));
  }, [token]);

  function handleLayout(e: LayoutChangeEvent) {
    setWidth(e.nativeEvent.layout.width);
  }

  function handleScrollEnd(e: NativeSyntheticEvent<NativeScrollEvent>) {
    if (!width) return;
    setPage(Math.round(e.nativeEvent.contentOffset.x / width));
  }

  if (announcements.length === 0) return null;

  return (
    <View className="mt-4" onLayout={handleLayout}>
      {width > 0 && (
        <ScrollView
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={handleScrollEnd}>
          {announcements.map((a) => (
            <View key={a.id} style={{ width }}>
              <GlassCard
                className="mr-0"
                onPress={a.linkUrl ? () => Linking.openURL(a.linkUrl!) : undefined}
                style={{ minHeight: 96 }}>
                <View className="flex-row items-center gap-3.5 p-4">
                  {a.imageUrl ? (
                    <Image
                      source={{ uri: a.imageUrl }}
                      style={{ width: 60, height: 60, borderRadius: 16, borderWidth: 1, borderColor: `${Colors.text}1F` }}
                      contentFit="cover"
                    />
                  ) : (
                    <View
                      className="h-11 w-11 items-center justify-center rounded-full"
                      style={{ backgroundColor: `${Colors.gold}1F` }}>
                      <Ionicons name="megaphone-outline" size={20} color={Colors.gold} />
                    </View>
                  )}
                  <View className="flex-1">
                    <Text className="text-sm font-bold text-lucrei-text">{a.title}</Text>
                    <Text className="mt-1 text-xs leading-4 text-lucrei-textMuted" numberOfLines={2}>
                      {a.body}
                    </Text>
                  </View>
                  {a.linkUrl ? <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} /> : null}
                </View>
              </GlassCard>
            </View>
          ))}
        </ScrollView>
      )}

      {announcements.length > 1 && (
        <View className="mt-2.5 flex-row items-center justify-center gap-1.5">
          {announcements.map((a, i) => (
            <View
              key={a.id}
              className="h-1.5 rounded-full"
              style={{ width: i === page ? 16 : 6, backgroundColor: i === page ? Colors.gold : `${Colors.text}26` }}
            />
          ))}
        </View>
      )}
    </View>
  );
}
