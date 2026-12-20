// --- 1. Service Worker Registration ---
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then(reg => console.log('Service Worker registered:', reg.scope))
      .catch(err => console.error('Service Worker registration failed:', err));
  });
}

// --- 2. IndexedDB Setup for Offline Audio Storage ---
const DB_NAME = 'OfflineMusicPlayerDB';
const DB_VERSION = 1;
const STORE_NAME = 'tracks';
let db;

function initDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
      }
    };

    request.onsuccess = (e) => {
      db = e.target.result;
      resolve(db);
    };

    request.onerror = (e) => reject(e.target.error);
  });
}

function saveTrackToDB(file) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_NAME], 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const trackRecord = {
      name: file.name.replace(/\.[^/.]+$/, ""), // Remove file extension for display
      type: file.type,
      size: file.size,
      blob: file, // Store the actual File/Blob offline
      addedAt: Date.now()
    };
    const request = store.add(trackRecord);
    request.onsuccess = () => resolve();
    request.onerror = (e) => reject(e.target.error);
  });
}

function getAllTracksFromDB() {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_NAME], 'readonly');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = (e) => reject(e.target.error);
  });
}

function deleteTrackFromDB(id) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_NAME], 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.delete(id);
    request.onsuccess = () => resolve();
    request.onerror = (e) => reject(e.target.error);
  });
}

// --- 3. App State & DOM Elements ---
let tracks = [];
let currentIndex = -1;
let isPlaying = false;
let isShuffle = false;
let repeatMode = 'off'; // 'off' | 'all' | 'one'
let currentObjectURL = null;

const audio = document.getElementById('audio-player');
const fileUpload = document.getElementById('file-upload');
const playlistEl = document.getElementById('playlist');
const trackCountEl = document.getElementById('track-count');
const trackTitleEl = document.getElementById('track-title');
const trackMetaEl = document.getElementById('track-meta');
const albumArtEl = document.getElementById('album-art');

const playPauseBtn = document.getElementById('play-pause-btn');
const playIcon = document.getElementById('play-icon');
const pauseIcon = document.getElementById('pause-icon');
const prevBtn = document.getElementById('prev-btn');
const nextBtn = document.getElementById('next-btn');
const shuffleBtn = document.getElementById('shuffle-btn');
const repeatBtn = document.getElementById('repeat-btn');
const repeatBadge = document.getElementById('repeat-badge');

const progressBar = document.getElementById('progress-bar');
const progressFill = document.getElementById('progress-fill');
const currentTimeEl = document.getElementById('current-time');
const durationEl = document.getElementById('duration');
const volumeSlider = document.getElementById('volume-slider');

// --- 4. Core Player Functions ---
async function loadLibrary() {
  tracks = await getAllTracksFromDB();
  trackCountEl.textContent = tracks.length;
  renderPlaylist();
}

function renderPlaylist() {
  playlistEl.innerHTML = '';

  if (tracks.length === 0) {
    playlistEl.innerHTML = `<li class="empty-state">No songs saved yet. Click "+ Add Music" to upload MP3, WAV, or M4A files.</li>`;
    return;
  }

  tracks.forEach((track, index) => {
    const li = document.createElement('li');
    li.className = `track-item ${index === currentIndex ? 'active' : ''}`;

    const sizeMB = (track.size / (1024 * 1024)).toFixed(2);
    li.innerHTML = `
      <div class="track-item-info">
        <span class="track-item-title">${escapeHTML(track.name)}</span>
        <span class="track-item-size">${sizeMB} MB</span>
      </div>
      <button class="delete-btn" title="Delete song" aria-label="Delete ${escapeHTML(track.name)}">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
          <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>
        </svg>
      </button>
    `;

    // Play song when clicked
    li.addEventListener('click', (e) => {
      if (e.target.closest('.delete-btn')) return;
      playTrack(index);
    });

    // Delete song
    li.querySelector('.delete-btn').addEventListener('click', async (e) => {
      e.stopPropagation();
      await removeTrack(track.id, index);
    });

    playlistEl.appendChild(li);
  });
}

function playTrack(index) {
  if (index < 0 || index >= tracks.length) return;

  // Revoke previous Blob URL to prevent memory leaks
  if (currentObjectURL) {
    URL.revokeObjectURL(currentObjectURL);
  }

  currentIndex = index;
  const track = tracks[currentIndex];
  currentObjectURL = URL.createObjectURL(track.blob);

  audio.src = currentObjectURL;
  audio.play();
  isPlaying = true;

  trackTitleEl.textContent = track.name;
  trackMetaEl.textContent = `Track ${currentIndex + 1} of ${tracks.length}`;
  updatePlayPauseUI();
  renderPlaylist();
}

function togglePlayPause() {
  if (tracks.length === 0) return;
  if (currentIndex === -1) {
    playTrack(0);
    return;
  }

  if (audio.paused) {
    audio.play();
    isPlaying = true;
  } else {
    audio.pause();
    isPlaying = false;
  }
  updatePlayPauseUI();
}

function updatePlayPauseUI() {
  if (isPlaying) {
    playIcon.style.display = 'none';
    pauseIcon.style.display = 'block';
    albumArtEl.classList.add('playing');
  } else {
    playIcon.style.display = 'block';
    pauseIcon.style.display = 'none';
    albumArtEl.classList.remove('playing');
  }
}

function playNext() {
  if (tracks.length === 0) return;

  if (isShuffle && tracks.length > 1) {
    let nextIndex;
    do {
      nextIndex = Math.floor(Math.random() * tracks.length);
    } while (nextIndex === currentIndex);
    playTrack(nextIndex);
  } else {
    const nextIndex = (currentIndex + 1) % tracks.length;
    playTrack(nextIndex);
  }
}

function playPrev() {
  if (tracks.length === 0) return;

  // Restart song if more than 3 seconds in
  if (audio.currentTime > 3) {
    audio.currentTime = 0;
    return;
  }

  const prevIndex = (currentIndex - 1 + tracks.length) % tracks.length;
  playTrack(prevIndex);
}

async function removeTrack(id, index) {
  await deleteTrackFromDB(id);

  if (index === currentIndex) {
    audio.pause();
    audio.src = '';
    isPlaying = false;
    currentIndex = -1;
    trackTitleEl.textContent = 'No Track Selected';
    trackMetaEl.textContent = 'Select a song from your library';
    progressFill.style.width = '0%';
    currentTimeEl.textContent = '0:00';
    durationEl.textContent = '0:00';
    updatePlayPauseUI();
  } else if (index < currentIndex) {
    currentIndex--;
  }

  await loadLibrary();
}

// --- 5. Event Listeners ---
fileUpload.addEventListener('change', async (e) => {
  const files = Array.from(e.target.files);
  for (const file of files) {
    await saveTrackToDB(file);
  }
  fileUpload.value = ''; // Reset input
  await loadLibrary();
});

playPauseBtn.addEventListener('click', togglePlayPause);
nextBtn.addEventListener('click', playNext);
prevBtn.addEventListener('click', playPrev);

shuffleBtn.addEventListener('click', () => {
  isShuffle = !isShuffle;
  shuffleBtn.classList.toggle('active', isShuffle);
});

repeatBtn.addEventListener('click', () => {
  if (repeatMode === 'off') {
    repeatMode = 'all';
    repeatBtn.classList.add('active');
    repeatBadge.style.display = 'none';
    repeatBtn.title = 'Repeat: All';
  } else if (repeatMode === 'all') {
    repeatMode = 'one';
    repeatBadge.style.display = 'flex';
    repeatBtn.title = 'Repeat: One';
  } else {
    repeatMode = 'off';
    repeatBtn.classList.remove('active');
    repeatBadge.style.display = 'none';
    repeatBtn.title = 'Repeat: Off';
  }
});

// Audio Events
audio.addEventListener('timeupdate', () => {
  if (!audio.duration) return;
  const percent = (audio.currentTime / audio.duration) * 100;
  progressFill.style.width = `${percent}%`;
  currentTimeEl.textContent = formatTime(audio.currentTime);
});

audio.addEventListener('loadedmetadata', () => {
  durationEl.textContent = formatTime(audio.duration);
});

audio.addEventListener('ended', () => {
  if (repeatMode === 'one') {
    audio.currentTime = 0;
    audio.play();
  } else if (repeatMode === 'all' || isShuffle || currentIndex < tracks.length - 1) {
    playNext();
  } else {
    isPlaying = false;
    updatePlayPauseUI();
  }
});

// Clickable Progress Bar
progressBar.addEventListener('click', (e) => {
  if (!audio.duration) return;
  const rect = progressBar.getBoundingClientRect();
  const clickX = e.clientX - rect.left;
  const newTime = (clickX / rect.width) * audio.duration;
  audio.currentTime = newTime;
});

// Volume Control
volumeSlider.addEventListener('input', (e) => {
  audio.volume = e.target.value;
});

// Utilities
function formatTime(seconds) {
  if (isNaN(seconds)) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function escapeHTML(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// Initialize App
initDB().then(loadLibrary);
