import { useCallback, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import {
  api,
  type GlobalSearchResults,
  type MiniProgramSummary,
} from '../../lib/api';
import { useAuth } from '../../context/auth-context';

function MenuRow({
  icon,
  iconColor,
  label,
  subtitle,
  onPress,
  isLast = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  iconColor: string;
  label: string;
  subtitle?: string;
  onPress: () => void;
  isLast?: boolean;
}) {
  return (
    <Pressable style={styles.row} onPress={onPress}>
      <View style={styles.rowIconWrap}>
        <Ionicons name={icon} size={22} color={iconColor} />
      </View>
      <View style={[styles.rowContent, !isLast && styles.rowBorder]}>
        <View style={{ flex: 1 }}>
          <Text style={styles.rowLabel}>{label}</Text>
          {!!subtitle && (
            <Text style={styles.rowSub} numberOfLines={1}>
              {subtitle}
            </Text>
          )}
        </View>
        <Ionicons name="chevron-forward" size={18} color="#C7C7CC" />
      </View>
    </Pressable>
  );
}

export default function DiscoverTab() {
  const { token } = useAuth();
  const router = useRouter();

  const [miniApps, setMiniApps] = useState<MiniProgramSummary[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GlobalSearchResults | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      if (!token) return;
      api
        .listMiniPrograms(token)
        .then(setMiniApps)
        .catch(() => {});
    }, [token]),
  );

  const handleSearch = async () => {
    const q = query.trim();
    if (!token || !q) return;
    try {
      setBusy(true);
      setStatus(null);
      const res = await api.globalSearch(token, q, 'all');
      setResults(res);
    } catch (e) {
      setStatus((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleReindex = async () => {
    if (!token || busy) return;
    try {
      setBusy(true);
      const res = await api.reindexSearch(token);
      setStatus(
        `Synced ${res.indexed.users} users · ${res.indexed.moments} moments · ${res.indexed.messages} messages`,
      );
    } catch (e) {
      setStatus((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openDirectChat = async (userId: string, name: string) => {
    if (!token) return;
    const convo = await api.createConversation(token, {
      type: 'DIRECT',
      memberIds: [userId],
      title: name,
    });
    router.push({
      pathname: '/chat/[id]',
      params: { id: convo.id, title: name },
    });
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
    >
      {/* Group 1: Moments */}
      <View style={styles.section}>
        <MenuRow
          icon="aperture-outline"
          iconColor="#576B95"
          label="Moments"
          onPress={() => router.push('/moments')}
          isLast
        />
      </View>

      {/* Group 2: Channels & Live */}
      <View style={styles.section}>
        <MenuRow
          icon="play-circle-outline"
          iconColor="#FA9D3B"
          label="Channels"
          subtitle="Short videos"
          onPress={() => router.push('/channels')}
          isLast
        />
      </View>

      {/* Group 3: Scan & Search */}
      <View style={styles.section}>
        <MenuRow
          icon="scan-outline"
          iconColor="#2782D7"
          label="Scan"
          subtitle="QR friend & pay token"
          onPress={() => router.push('/scan')}
        />
        <MenuRow
          icon="search-outline"
          iconColor="#E64340"
          label="Search"
          subtitle="People, moments & messages"
          onPress={() => setSearchOpen((v) => !v)}
          isLast
        />
      </View>

      {/* Expandable WeChat Search Panel */}
      {searchOpen && (
        <View style={styles.searchCard}>
          <View style={styles.searchRow}>
            <TextInput
              style={styles.input}
              value={query}
              onChangeText={setQuery}
              placeholder="Search people, moments, chats…"
              placeholderTextColor="#999"
              onSubmitEditing={handleSearch}
            />
            <Pressable
              style={styles.searchBtn}
              onPress={handleSearch}
              disabled={busy}
            >
              <Text style={styles.searchBtnText}>Search</Text>
            </Pressable>
          </View>

          <Pressable style={styles.reindexBtn} onPress={handleReindex}>
            <Ionicons name="refresh-outline" size={14} color="#07C160" />
            <Text style={styles.reindexText}>Sync Search Index</Text>
          </Pressable>

          {status && <Text style={styles.status}>{status}</Text>}

          {results && (
            <View style={styles.resultsWrap}>
              {results.users.map((u) => (
                <Pressable
                  key={u.id}
                  style={styles.resultRow}
                  onPress={() => openDirectChat(u.id, u.display_name)}
                >
                  <Ionicons name="person-outline" size={16} color="#576B95" />
                  <Text style={styles.resultTitle}>{u.display_name}</Text>
                  <Text style={styles.resultMeta}>@{u.handle}</Text>
                </Pressable>
              ))}
              {results.moments.map((m) => (
                <View key={m.id} style={styles.resultRow}>
                  <Ionicons name="aperture-outline" size={16} color="#07C160" />
                  <Text style={styles.resultTitle} numberOfLines={1}>
                    {m.author_name}: {m.content}
                  </Text>
                </View>
              ))}
              {results.messages.map((msg) => (
                <Pressable
                  key={msg.id}
                  style={styles.resultRow}
                  onPress={() =>
                    router.push({
                      pathname: '/chat/[id]',
                      params: { id: msg.conversation_id },
                    })
                  }
                >
                  <Ionicons
                    name="chatbubble-outline"
                    size={16}
                    color="#666"
                  />
                  <Text style={styles.resultTitle} numberOfLines={1}>
                    {msg.body}
                  </Text>
                </Pressable>
              ))}
              {results.users.length === 0 &&
                results.moments.length === 0 &&
                results.messages.length === 0 && (
                  <Text style={styles.empty}>No results found.</Text>
                )}
            </View>
          )}
        </View>
      )}

      {/* Group 4: Mini Programs (WeChat-style clean list, no emojis) */}
      <View style={styles.section}>
        <View style={styles.sectionHeaderRow}>
          <Ionicons name="infinite-outline" size={20} color="#6467F0" />
          <Text style={styles.sectionHeaderText}>Mini Programs</Text>
        </View>

        {miniApps.map((app, index) => (
          <MenuRow
            key={app.id}
            icon="apps-outline"
            iconColor="#6467F0"
            label={app.name}
            subtitle={app.category}
            onPress={() =>
              router.push({
                pathname: '/mini-app/[slug]',
                params: { slug: app.slug },
              })
            }
            isLast={index === miniApps.length - 1}
          />
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#EDEDED' },
  content: { paddingTop: 8, paddingBottom: 24, gap: 8 },
  section: {
    backgroundColor: '#FFF',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#E5E5E5',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#ECECEC',
  },
  sectionHeaderText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#666',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
    backgroundColor: '#FFF',
  },
  rowIconWrap: {
    width: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  rowContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingRight: 14,
    gap: 8,
  },
  rowBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#ECECEC',
  },
  rowLabel: { fontSize: 16, color: '#191919', fontWeight: '400' },
  rowSub: { fontSize: 12, color: '#888', marginTop: 2 },
  searchCard: {
    backgroundColor: '#FFF',
    padding: 14,
    gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#E5E5E5',
  },
  searchRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: {
    flex: 1,
    minWidth: 0,
    backgroundColor: '#F5F5F5',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: '#111',
  },
  searchBtn: {
    backgroundColor: '#07C160',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  searchBtnText: { color: '#FFF', fontWeight: '600', fontSize: 14 },
  reindexBtn: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  reindexText: { fontSize: 12, fontWeight: '600', color: '#07C160' },
  status: { fontSize: 12, color: '#067A3C' },
  resultsWrap: { gap: 6 },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F7F7F7',
    padding: 10,
    borderRadius: 8,
  },
  resultTitle: { fontSize: 14, color: '#191919', flex: 1 },
  resultMeta: { fontSize: 12, color: '#888' },
  empty: { fontSize: 13, color: '#888', textAlign: 'center', padding: 6 },
});