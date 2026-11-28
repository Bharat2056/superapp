import { useCallback, useState } from 'react';
import {
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import {
  api,
  type FriendItem,
  type MomentPost,
  type MomentVisibility,
} from '../../lib/api';
import { useAuth } from '../../context/auth-context';

const VISIBILITY_OPTIONS: Array<{ value: MomentVisibility; label: string }> = [
  { value: 'FRIENDS', label: 'Friends' },
  { value: 'PUBLIC', label: 'Public' },
  { value: 'PRIVATE', label: 'Only Me' },
  { value: 'CUSTOM_ALLOW', label: 'Allow Only…' },
  { value: 'CUSTOM_BLOCK', label: 'Hide From…' },
];

export default function MomentsTab() {
  const { token } = useAuth();
  const [posts, setPosts] = useState<MomentPost[]>([]);
  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  // Composer state
  const [content, setContent] = useState('');
  const [visibility, setVisibility] = useState<MomentVisibility>('FRIENDS');
  const [selectedFriends, setSelectedFriends] = useState<string[]>([]);
  const [uploadedMedia, setUploadedMedia] = useState<
    Array<{ key: string; url: string }>
  >([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Comment drafts per moment
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});

  const loadFeed = useCallback(async () => {
    if (!token) return;
    try {
      setRefreshing(true);
      const [feed, friendList] = await Promise.all([
        api.getMomentsFeed(token),
        api.listFriends(token),
      ]);
      setPosts(feed);
      setFriends(friendList);
    } catch (e) {
      setStatusMsg((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, [token]);

  useFocusEffect(
    useCallback(() => {
      loadFeed();
    }, [loadFeed]),
  );

  const handlePickAndUploadPhoto = async () => {
    if (!token || busy) return;
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.85,
    });
    if (picked.canceled || !picked.assets[0]) return;

    const asset = picked.assets[0];
    try {
      setBusy(true);
      setStatusMsg('Uploading to local S3…');
      const uploaded = await api.uploadFileToS3(
        token,
        {
          uri: asset.uri,
          filename: asset.fileName ?? 'photo.jpg',
          contentType: asset.mimeType ?? 'image/jpeg',
        },
        'moments',
      );
      setUploadedMedia((prev) => [
        ...prev,
        { key: uploaded.key, url: uploaded.downloadUrl },
      ]);
      setStatusMsg('Photo uploaded to S3!');
    } catch (e) {
      setStatusMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleFriendSelection = (friendId: string) => {
    setSelectedFriends((prev) =>
      prev.includes(friendId)
        ? prev.filter((id) => id !== friendId)
        : [...prev, friendId],
    );
  };

  const handlePostMoment = async () => {
    if (!token || busy) return;
    if (!content.trim() && uploadedMedia.length === 0) {
      setStatusMsg('Write something or attach a photo first.');
      return;
    }

    try {
      setBusy(true);
      setStatusMsg(null);
      const created = await api.createMoment(token, {
        content: content.trim() || undefined,
        mediaKeys: uploadedMedia.map((m) => m.key),
        visibility,
        targetUserIds:
          visibility === 'CUSTOM_ALLOW' || visibility === 'CUSTOM_BLOCK'
            ? selectedFriends
            : undefined,
      });
      setPosts((prev) => [created, ...prev]);
      setContent('');
      setUploadedMedia([]);
      setSelectedFriends([]);
    } catch (e) {
      setStatusMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleLike = async (momentId: string) => {
    if (!token) return;
    const res = await api.toggleMomentLike(token, momentId);
    setPosts((prev) =>
      prev.map((p) =>
        p.id === momentId
          ? {
              ...p,
              liked_by_me: res.liked,
              likes_count: p.likes_count + (res.liked ? 1 : -1),
            }
          : p,
      ),
    );
  };

  const handleComment = async (momentId: string) => {
    const text = commentDrafts[momentId]?.trim();
    if (!token || !text) return;
    const comment = await api.commentMoment(token, momentId, text);
    setCommentDrafts((prev) => ({ ...prev, [momentId]: '' }));
    setPosts((prev) =>
      prev.map((p) =>
        p.id === momentId ? { ...p, comments: [...p.comments, comment] } : p,
      ),
    );
  };

  const needsFriendPicker =
    visibility === 'CUSTOM_ALLOW' || visibility === 'CUSTOM_BLOCK';

  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={styles.listContent}
      data={posts}
      keyExtractor={(item) => item.id}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={loadFeed} />
      }
      ListHeaderComponent={
        <View style={styles.composerCard}>
          <TextInput
            style={styles.composerInput}
            value={content}
            onChangeText={setContent}
            placeholder="Share a Moment…"
            multiline
          />

          {uploadedMedia.length > 0 && (
            <View style={styles.previewRow}>
              {uploadedMedia.map((m) => (
                <Image key={m.key} source={{ uri: m.url }} style={styles.thumb} />
              ))}
            </View>
          )}

          <Text style={styles.privacyLabel}>Who can see this?</Text>
          <View style={styles.chipRow}>
            {VISIBILITY_OPTIONS.map((opt) => (
              <Pressable
                key={opt.value}
                style={[
                  styles.chip,
                  visibility === opt.value && styles.chipActive,
                ]}
                onPress={() => setVisibility(opt.value)}
              >
                <Text
                  style={[
                    styles.chipText,
                    visibility === opt.value && styles.chipTextActive,
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            ))}
          </View>

          {needsFriendPicker && (
            <View style={styles.friendBox}>
              <Text style={styles.privacyLabel}>
                {visibility === 'CUSTOM_ALLOW'
                  ? 'Select friends allowed to view:'
                  : 'Select friends to hide from:'}
              </Text>
              <View style={styles.chipRow}>
                {friends.length === 0 ? (
                  <Text style={styles.muted}>No friends added yet.</Text>
                ) : (
                  friends.map((f) => {
                    const active = selectedFriends.includes(f.id);
                    return (
                      <Pressable
                        key={f.id}
                        style={[styles.chip, active && styles.chipActive]}
                        onPress={() => toggleFriendSelection(f.id)}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            active && styles.chipTextActive,
                          ]}
                        >
                          {f.display_name} (@{f.handle})
                        </Text>
                      </Pressable>
                    );
                  })
                )}
              </View>
            </View>
          )}

          {statusMsg && <Text style={styles.status}>{statusMsg}</Text>}

          <View style={styles.composerActions}>
            <Pressable
              style={styles.photoBtn}
              onPress={handlePickAndUploadPhoto}
              disabled={busy}
            >
              <Text style={styles.photoBtnText}>📷 Photo (S3)</Text>
            </Pressable>
            <Pressable
              style={styles.postBtn}
              onPress={handlePostMoment}
              disabled={busy}
            >
              <Text style={styles.postBtnText}>
                {busy ? 'Working…' : 'Post Moment'}
              </Text>
            </Pressable>
          </View>
        </View>
      }
      ListEmptyComponent={
        <Text style={styles.empty}>
          No moments yet. Post your first photo or update above!
        </Text>
      }
      renderItem={({ item }) => (
        <View style={styles.postCard}>
          <View style={styles.postHeader}>
            <View>
              <Text style={styles.authorName}>{item.author_name}</Text>
              <Text style={styles.meta}>
                @{item.author_handle} · {new Date(item.created_at).toLocaleString()}
              </Text>
            </View>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{item.visibility}</Text>
            </View>
          </View>

          {item.content && <Text style={styles.postBody}>{item.content}</Text>}

          {item.media_urls.length > 0 && (
            <View style={styles.mediaGrid}>
              {item.media_urls.map((url, idx) => (
                <Image
                  key={`${item.id}-${idx}`}
                  source={{ uri: url }}
                  style={styles.postImage}
                  resizeMode="cover"
                />
              ))}
            </View>
          )}

          <View style={styles.actionRow}>
            <Pressable
              style={styles.likeBtn}
              onPress={() => handleToggleLike(item.id)}
            >
              <Text style={styles.likeText}>
                {item.liked_by_me ? '❤️' : '🤍'} {item.likes_count}
              </Text>
            </Pressable>
            <Text style={styles.meta}>{item.comments.length} comments</Text>
          </View>

          {item.comments.length > 0 && (
            <View style={styles.commentsBox}>
              {item.comments.map((c) => (
                <Text key={c.id} style={styles.commentLine}>
                  <Text style={styles.commentAuthor}>{c.author_name}: </Text>
                  {c.body}
                </Text>
              ))}
            </View>
          )}

          <View style={styles.commentComposer}>
            <TextInput
              style={styles.commentInput}
              value={commentDrafts[item.id] ?? ''}
              onChangeText={(t) =>
                setCommentDrafts((prev) => ({ ...prev, [item.id]: t }))
              }
              placeholder="Write a comment…"
              onSubmitEditing={() => handleComment(item.id)}
            />
            <Pressable
              style={styles.commentSend}
              onPress={() => handleComment(item.id)}
            >
              <Text style={styles.commentSendText}>Reply</Text>
            </Pressable>
          </View>
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F2F2F2' },
  listContent: { padding: 12, gap: 12 },
  composerCard: { backgroundColor: '#FFF', borderRadius: 12, padding: 14, gap: 10 },
  composerInput: {
    borderWidth: 1,
    borderColor: '#E2E2E2',
    borderRadius: 8,
    padding: 10,
    minHeight: 68,
    fontSize: 15,
  },
  previewRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: { width: 72, height: 72, borderRadius: 8, backgroundColor: '#EEE' },
  privacyLabel: { fontSize: 12, fontWeight: '600', color: '#666' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#F0F0F0',
  },
  chipActive: { backgroundColor: '#07C160' },
  chipText: { fontSize: 12, color: '#333', fontWeight: '600' },
  chipTextActive: { color: '#FFF' },
  friendBox: { backgroundColor: '#FAFAFA', padding: 10, borderRadius: 8, gap: 6 },
  muted: { fontSize: 12, color: '#888' },
  status: { fontSize: 12, color: '#07C160', fontWeight: '600' },
  composerActions: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  photoBtn: {
    backgroundColor: '#EAF8F0',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
  },
  photoBtnText: { color: '#07C160', fontWeight: '600' },
  postBtn: {
    backgroundColor: '#07C160',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 8,
  },
  postBtnText: { color: '#FFF', fontWeight: '600' },
  empty: { textAlign: 'center', color: '#888', padding: 28 },
  postCard: { backgroundColor: '#FFF', borderRadius: 12, padding: 14, gap: 10 },
  postHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  authorName: { fontSize: 15, fontWeight: '700', color: '#111' },
  meta: { fontSize: 11, color: '#888' },
  badge: { backgroundColor: '#EFEFEF', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeText: { fontSize: 10, fontWeight: '700', color: '#555' },
  postBody: { fontSize: 15, color: '#222', lineHeight: 21 },
  mediaGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  postImage: { width: 220, height: 180, borderRadius: 10, backgroundColor: '#EEE' },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  likeBtn: { paddingVertical: 4, paddingHorizontal: 8, backgroundColor: '#F7F7F7', borderRadius: 6 },
  likeText: { fontSize: 13, fontWeight: '600' },
  commentsBox: { backgroundColor: '#F7F7F7', borderRadius: 8, padding: 10, gap: 4 },
  commentLine: { fontSize: 13, color: '#222' },
  commentAuthor: { fontWeight: '700', color: '#07C160' },
  commentComposer: { flexDirection: 'row', gap: 8 },
  commentInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#E5E5E5',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13,
  },
  commentSend: {
    backgroundColor: '#07C160',
    paddingHorizontal: 12,
    justifyContent: 'center',
    borderRadius: 8,
  },
  commentSendText: { color: '#FFF', fontSize: 12, fontWeight: '600' },
});