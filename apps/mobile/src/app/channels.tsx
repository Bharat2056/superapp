import { useCallback, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { useVideoPlayer, VideoView } from 'expo-video';
import { api, type ChannelVideo } from '../lib/api';
import { useAuth } from '../context/auth-context';

function ChannelVideoCard({
  video,
  onLike,
  onComment,
}: {
  video: ChannelVideo;
  onLike: (id: string) => void;
  onComment: (id: string, body: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState('');
  const player = useVideoPlayer(video.video_url, (p) => {
    p.loop = true;
  });

  const submit = async () => {
    if (!draft.trim()) return;
    await onComment(video.id, draft.trim());
    setDraft('');
  };

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.author}>{video.author_name}</Text>
        <Text style={styles.handle}>@{video.author_handle}</Text>
      </View>

      <VideoView
        player={player}
        style={styles.video}
        nativeControls
        contentFit="contain"
      />

      {!!video.caption && <Text style={styles.caption}>{video.caption}</Text>}

      <View style={styles.actions}>
        <Pressable style={styles.likeBtn} onPress={() => onLike(video.id)}>
          <Text style={styles.likeText}>
            {video.liked_by_me ? '❤️' : '🤍'} {video.likes_count}
          </Text>
        </Pressable>
        <Text style={styles.handle}>{video.comments.length} comments</Text>
      </View>

      {video.comments.length > 0 && (
        <View style={styles.commentsBox}>
          {video.comments.map((c) => (
            <Text key={c.id} style={styles.commentLine}>
              <Text style={styles.commentAuthor}>{c.author_name}: </Text>
              {c.body}
            </Text>
          ))}
        </View>
      )}

      <View style={styles.commentRow}>
        <TextInput
          style={styles.commentInput}
          value={draft}
          onChangeText={setDraft}
          placeholder="Add a comment…"
          placeholderTextColor="#888"
          onSubmitEditing={submit}
        />
        <Pressable style={styles.replyBtn} onPress={submit}>
          <Text style={styles.replyText}>Send</Text>
        </Pressable>
      </View>
    </View>
  );
}

export default function ChannelsScreen() {
  const { token } = useAuth();
  const [videos, setVideos] = useState<ChannelVideo[]>([]);
  const [caption, setCaption] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const loadFeed = useCallback(async () => {
    if (!token) return;
    try {
      setRefreshing(true);
      const data = await api.getChannelsFeed(token);
      setVideos(data);
    } catch (e) {
      setStatus((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, [token]);

  useFocusEffect(
    useCallback(() => {
      loadFeed();
    }, [loadFeed]),
  );

  const handleUploadVideo = async () => {
    if (!token || busy) return;
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      quality: 0.8,
    });
    if (picked.canceled || !picked.assets[0]) return;

    const asset = picked.assets[0];
    try {
      setBusy(true);
      setStatus('Uploading short video to S3…');
      const uploaded = await api.uploadFileToS3(
        token,
        {
          uri: asset.uri,
          filename: asset.fileName ?? 'clip.mp4',
          contentType: asset.mimeType ?? 'video/mp4',
        },
        'channels',
      );

      const created = await api.createChannelVideo(token, {
        caption: caption.trim(),
        videoKey: uploaded.key,
        durationMs: asset.duration ? Math.round(asset.duration) : undefined,
      });

      setVideos((prev) => [created, ...prev]);
      setCaption('');
      setStatus('Published to Channels!');
    } catch (e) {
      setStatus((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleLike = async (videoId: string) => {
    if (!token) return;
    const res = await api.toggleChannelLike(token, videoId);
    setVideos((prev) =>
      prev.map((v) =>
        v.id === videoId
          ? {
              ...v,
              liked_by_me: res.liked,
              likes_count: v.likes_count + (res.liked ? 1 : -1),
            }
          : v,
      ),
    );
  };

  const handleComment = async (videoId: string, body: string) => {
    if (!token) return;
    const created = await api.commentChannelVideo(token, videoId, body);
    setVideos((prev) =>
      prev.map((v) =>
        v.id === videoId ? { ...v, comments: [...v.comments, created] } : v,
      ),
    );
  };

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: '🎬 Channels' }} />
      <FlatList
        data={videos}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={loadFeed} />
        }
        ListHeaderComponent={
          <View style={styles.uploader}>
            <Text style={styles.title}>Post a Short Video</Text>
            <TextInput
              style={styles.input}
              value={caption}
              onChangeText={setCaption}
              placeholder="Write a caption before picking a video…"
              placeholderTextColor="#888"
            />
            {status && <Text style={styles.status}>{status}</Text>}
            <Pressable
              style={styles.uploadBtn}
              onPress={handleUploadVideo}
              disabled={busy}
            >
              <Text style={styles.uploadText}>
                {busy ? 'Uploading…' : '🎬 Pick & Publish Video (S3)'}
              </Text>
            </Pressable>
          </View>
        }
        ListEmptyComponent={
          <Text style={styles.empty}>
            No short videos yet. Upload your first clip above!
          </Text>
        }
        renderItem={({ item }) => (
          <ChannelVideoCard
            video={item}
            onLike={handleLike}
            onComment={handleComment}
          />
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0E1116' },
  list: { padding: 12, gap: 14 },
  uploader: { backgroundColor: '#181D25', borderRadius: 14, padding: 14, gap: 10 },
  title: { color: '#FFF', fontSize: 16, fontWeight: '700' },
  input: {
    backgroundColor: '#232A35',
    color: '#FFF',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  status: { color: '#4ADE80', fontSize: 12, fontWeight: '600' },
  uploadBtn: {
    backgroundColor: '#07C160',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  uploadText: { color: '#FFF', fontWeight: '700', fontSize: 14 },
  empty: { color: '#8B949E', textAlign: 'center', padding: 28 },
  card: { backgroundColor: '#181D25', borderRadius: 14, padding: 12, gap: 10 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  author: { color: '#FFF', fontWeight: '700', fontSize: 15 },
  handle: { color: '#8B949E', fontSize: 12 },
  video: { width: '100%', height: 360, borderRadius: 10, backgroundColor: '#000' },
  caption: { color: '#F0F6FC', fontSize: 14, lineHeight: 20 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  likeBtn: { backgroundColor: '#232A35', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  likeText: { color: '#FFF', fontWeight: '600', fontSize: 13 },
  commentsBox: { backgroundColor: '#12161D', borderRadius: 8, padding: 10, gap: 4 },
  commentLine: { color: '#D1D5DB', fontSize: 13 },
  commentAuthor: { color: '#07C160', fontWeight: '700' },
  commentRow: { flexDirection: 'row', gap: 8 },
  commentInput: {
    flex: 1,
    backgroundColor: '#232A35',
    color: '#FFF',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13,
  },
  replyBtn: { backgroundColor: '#07C160', paddingHorizontal: 14, justifyContent: 'center', borderRadius: 8 },
  replyText: { color: '#FFF', fontWeight: '700', fontSize: 12 },
});