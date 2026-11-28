import { useCallback, useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Tabs, useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { api, type ChatDirectoryUser } from '../../lib/api';
import { useAuth } from '../../context/auth-context';

interface ConversationRow {
  id: string;
  type?: string;
  title?: string | null;
  peer_name?: string | null;
  peer_handle?: string | null;
  last_message_body?: string | null;
  last_message_type?: string | null;
  last_message_at?: string | null;
}

export default function ChatsTab() {
  const { token } = useAuth();
  const router = useRouter();

  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  // New Chat / Contact Picker Modal
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<'DIRECT' | 'GROUP'>('DIRECT');
  const [people, setPeople] = useState<ChatDirectoryUser[]>([]);
  const [peopleQuery, setPeopleQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [groupTitle, setGroupTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [pickerErr, setPickerErr] = useState<string | null>(null);

  const loadConversations = useCallback(async () => {
    if (!token) return;
    try {
      setRefreshing(true);
const list = (await api.listConversations(token)) as ConversationRow[];
      setConversations(list);
    } catch {
      // Keep cached list on transient error
    } finally {
      setRefreshing(false);
    }
  }, [token]);

  useFocusEffect(
    useCallback(() => {
      loadConversations();
    }, [loadConversations]),
  );

  const openNewChatModal = async () => {
    if (!token) return;
    setPickerErr(null);
    setPickerMode('DIRECT');
    setSelectedIds([]);
    setGroupTitle('');
    setPeopleQuery('');
    setPickerOpen(true);
    try {
      const list = await api.listChatPeople(token);
      setPeople(list);
    } catch (e) {
      setPickerErr((e as Error).message);
    }
  };

  const handleStartDirect = async (person: ChatDirectoryUser) => {
    if (!token || busy) return;
    try {
      setBusy(true);
      setPickerErr(null);

      // Reuse an existing direct chat if one already matches this user's name
      const existing = conversations.find(
        (c) =>
          c.type !== 'GROUP' &&
          (c.peer_handle === person.handle || c.title === person.display_name),
      );
      if (existing) {
        setPickerOpen(false);
        router.push({
          pathname: '/chat/[id]',
          params: { id: existing.id, title: person.display_name },
        });
        return;
      }

      const created = await api.createConversation(token, {
        type: 'DIRECT',
        memberIds: [person.id],
        title: person.display_name,
      });
      setPickerOpen(false);
      await loadConversations();
      router.push({
        pathname: '/chat/[id]',
        params: { id: created.id, title: person.display_name },
      });
    } catch (e) {
      setPickerErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleGroupMember = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleCreateGroup = async () => {
    if (!token || busy || selectedIds.length === 0) return;
    const finalTitle = groupTitle.trim() || `Group (${selectedIds.length + 1})`;
    try {
      setBusy(true);
      setPickerErr(null);
      const created = await api.createConversation(token, {
        type: 'GROUP',
        memberIds: selectedIds,
        title: finalTitle,
      });
      setPickerOpen(false);
      await loadConversations();
      router.push({
        pathname: '/chat/[id]',
        params: { id: created.id, title: finalTitle },
      });
    } catch (e) {
      setPickerErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => {
      const label = (c.peer_name || c.title || 'Direct Chat').toLowerCase();
      return label.includes(q);
    });
  }, [conversations, search]);

  const filteredPeople = useMemo(() => {
    const q = peopleQuery.trim().toLowerCase();
    if (!q) return people;
    return people.filter(
      (p) =>
        p.display_name.toLowerCase().includes(q) ||
        p.handle.toLowerCase().includes(q),
    );
  }, [people, peopleQuery]);

  const formatPreview = (c: ConversationRow) => {
    if (c.last_message_type === 'RED_ENVELOPE') {
      return `[Red Packet] ${c.last_message_body ?? 'Best wishes!'}`;
    }
    if (c.last_message_type === 'IMAGE') return '[Photo]';
    if (c.last_message_body) return c.last_message_body;
    return c.type === 'GROUP' ? 'Group conversation' : 'Tap to message';
  };

  return (
    <View style={styles.container}>
      <Tabs.Screen
        options={{
          title: 'Chats',
          headerStyle: { backgroundColor: '#EDEDED' },
          headerShadowVisible: false,
          headerRight: () => (
            <Pressable style={styles.headerAddBtn} onPress={openNewChatModal}>
              <Ionicons name="add-circle-outline" size={25} color="#191919" />
            </Pressable>
          ),
        }}
      />

      {/* WeChat-style Search Bar */}
      <View style={styles.searchWrap}>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={16} color="#888" />
          <TextInput
            style={styles.searchInput}
            value={search}
            onChangeText={setSearch}
            placeholder="Search"
            placeholderTextColor="#999"
          />
        </View>
      </View>

      <FlatList
        data={filteredConversations}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={loadConversations} />
        }
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons name="chatbubbles-outline" size={40} color="#C0C0C0" />
            <Text style={styles.emptyTitle}>No chats yet</Text>
            <Pressable style={styles.startBtn} onPress={openNewChatModal}>
              <Text style={styles.startBtnText}>Start a New Chat</Text>
            </Pressable>
          </View>
        }
        renderItem={({ item }) => {
          const displayTitle = item.peer_name || item.title || 'Direct Chat';
          const isGroup = item.type === 'GROUP';
          return (
            <Pressable
              style={styles.row}
              onPress={() =>
                router.push({
                  pathname: '/chat/[id]',
                  params: { id: item.id, title: displayTitle },
                })
              }
            >
              <View style={[styles.avatar, isGroup && styles.groupAvatar]}>
                {isGroup ? (
                  <Ionicons name="people" size={22} color="#FFF" />
                ) : (
                  <Text style={styles.avatarText}>
                    {displayTitle.charAt(0).toUpperCase()}
                  </Text>
                )}
              </View>
              <View style={styles.rowBody}>
                <View style={styles.rowTop}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {displayTitle}
                  </Text>
                  {item.last_message_at && (
                    <Text style={styles.rowTime}>
                      {new Date(item.last_message_at).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </Text>
                  )}
                </View>
                <Text style={styles.rowSub} numberOfLines={1}>
                  {formatPreview(item)}
                </Text>
              </View>
            </Pressable>
          );
        }}
      />

      {/* Choose Person / New Group Chat Modal */}
      <Modal visible={pickerOpen} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>New Chat</Text>
              <Pressable onPress={() => setPickerOpen(false)}>
                <Ionicons name="close" size={24} color="#333" />
              </Pressable>
            </View>

            {/* Mode Switcher: Direct vs Group */}
            <View style={styles.modeRow}>
              <Pressable
                style={[
                  styles.modePill,
                  pickerMode === 'DIRECT' && styles.modePillActive,
                ]}
                onPress={() => setPickerMode('DIRECT')}
              >
                <Text
                  style={[
                    styles.modeText,
                    pickerMode === 'DIRECT' && styles.modeTextActive,
                  ]}
                >
                  Direct Chat
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.modePill,
                  pickerMode === 'GROUP' && styles.modePillActive,
                ]}
                onPress={() => setPickerMode('GROUP')}
              >
                <Text
                  style={[
                    styles.modeText,
                    pickerMode === 'GROUP' && styles.modeTextActive,
                  ]}
                >
                  New Group ({selectedIds.length})
                </Text>
              </Pressable>
            </View>

            {pickerMode === 'GROUP' && (
              <TextInput
                style={styles.groupInput}
                value={groupTitle}
                onChangeText={setGroupTitle}
                placeholder="Group name (e.g. Weekend Plans)"
                placeholderTextColor="#999"
              />
            )}

            <View style={styles.pickerSearch}>
              <Ionicons name="search-outline" size={16} color="#888" />
              <TextInput
                style={styles.searchInput}
                value={peopleQuery}
                onChangeText={setPeopleQuery}
                placeholder="Filter by name or @handle"
                placeholderTextColor="#999"
              />
            </View>

            {pickerErr && <Text style={styles.errText}>{pickerErr}</Text>}

            <FlatList
              data={filteredPeople}
              keyExtractor={(p) => p.id}
              style={styles.peopleList}
              ListEmptyComponent={
                <Text style={styles.emptyPeople}>
                  No other users found. Sign in with another phone number in an
                  Incognito window to create more accounts.
                </Text>
              }
              renderItem={({ item }) => {
                const checked = selectedIds.includes(item.id);
                const isOfficial = item.account_type === 'OFFICIAL';
                return (
                  <Pressable
                    style={styles.personRow}
                    disabled={busy}
                    onPress={() =>
                      pickerMode === 'DIRECT'
                        ? handleStartDirect(item)
                        : toggleGroupMember(item.id)
                    }
                  >
                    <View
                      style={[
                        styles.personAvatar,
                        isOfficial && styles.officialAvatar,
                      ]}
                    >
                      <Text style={styles.avatarText}>
                        {item.display_name.charAt(0).toUpperCase()}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={styles.nameLine}>
                        <Text style={styles.personName}>{item.display_name}</Text>
                        {isOfficial && (
                          <Text style={styles.officialTag}>OFFICIAL</Text>
                        )}
                      </View>
                      <Text style={styles.personHandle}>@{item.handle}</Text>
                    </View>
                    {pickerMode === 'GROUP' ? (
                      <Ionicons
                        name={checked ? 'checkbox' : 'square-outline'}
                        size={22}
                        color={checked ? '#07C160' : '#BBB'}
                      />
                    ) : (
                      <Ionicons
                        name="chevron-forward"
                        size={18}
                        color="#BBB"
                      />
                    )}
                  </Pressable>
                );
              }}
            />

            {pickerMode === 'GROUP' && (
              <Pressable
                style={[
                  styles.createGroupBtn,
                  (selectedIds.length === 0 || busy) && { opacity: 0.45 },
                ]}
                disabled={selectedIds.length === 0 || busy}
                onPress={handleCreateGroup}
              >
                <Text style={styles.startBtnText}>
                  {busy ? 'Creating…' : `Create Group (${selectedIds.length})`}
                </Text>
              </Pressable>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFF' },
  headerAddBtn: { marginRight: 14, padding: 2 },
  searchWrap: {
    backgroundColor: '#EDEDED',
    paddingHorizontal: 12,
    paddingBottom: 10,
    paddingTop: 2,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF',
    borderRadius: 8,
    paddingHorizontal: 10,
    height: 36,
    gap: 6,
  },
  searchInput: { flex: 1, minWidth: 0, fontSize: 14, color: '#111' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#ECECEC',
  },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: 8,
    backgroundColor: '#07C160',
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupAvatar: { backgroundColor: '#576B95' },
  avatarText: { color: '#FFF', fontSize: 18, fontWeight: '700' },
  rowBody: { flex: 1, gap: 3 },
  rowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rowTitle: { fontSize: 16, fontWeight: '600', color: '#111', flex: 1 },
  rowTime: { fontSize: 11, color: '#999', marginLeft: 8 },
  rowSub: { fontSize: 13, color: '#888' },
  emptyBox: { alignItems: 'center', paddingTop: 80, gap: 10 },
  emptyTitle: { fontSize: 15, color: '#777' },
  startBtn: {
    backgroundColor: '#07C160',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 8,
  },
  startBtnText: { color: '#FFF', fontWeight: '700', fontSize: 14 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFF',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 16,
    maxHeight: '82%',
    gap: 10,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sheetTitle: { fontSize: 17, fontWeight: '700', color: '#111' },
  modeRow: { flexDirection: 'row', gap: 8 },
  modePill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#F2F2F2',
    alignItems: 'center',
  },
  modePillActive: { backgroundColor: '#EAF8F0' },
  modeText: { fontSize: 13, fontWeight: '600', color: '#666' },
  modeTextActive: { color: '#07C160' },
  groupInput: {
    borderWidth: 1,
    borderColor: '#DDD',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  pickerSearch: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F5F5F5',
    borderRadius: 8,
    paddingHorizontal: 10,
    height: 36,
    gap: 6,
  },
  errText: { color: '#D32F2F', fontSize: 12 },
  peopleList: { maxHeight: 340 },
  emptyPeople: { color: '#888', fontSize: 13, textAlign: 'center', padding: 20 },
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#F0F0F0',
  },
  personAvatar: {
    width: 40,
    height: 40,
    borderRadius: 8,
    backgroundColor: '#576B95',
    alignItems: 'center',
    justifyContent: 'center',
  },
  officialAvatar: { backgroundColor: '#F59E0B' },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  personName: { fontSize: 15, fontWeight: '600', color: '#111' },
  officialTag: {
    fontSize: 9,
    fontWeight: '700',
    color: '#B45309',
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  personHandle: { fontSize: 12, color: '#888' },
  createGroupBtn: {
    backgroundColor: '#07C160',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
});