package main

import (
	"bufio"
	"crypto/sha1"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"math/rand"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const savePath = "data/save.json"
const scoresPath = "data/scores.json"

type message struct {
	Type   string          `json:"type"`
	Room   string          `json:"room,omitempty"`
	Client string          `json:"client,omitempty"`
	Data   json.RawMessage `json:"data,omitempty"`
}

type scoreEntry struct {
	Name      string `json:"name"`
	Rank      int    `json:"rank"`
	Score     int    `json:"score"`
	Time      string `json:"time"`
	Mode      string `json:"mode,omitempty"`
	Map       string `json:"map,omitempty"`
	CreatedAt string `json:"createdAt,omitempty"`
}

type client struct {
	id   string
	room *room
	conn *wsConn
	send chan []byte
}

type room struct {
	id      string
	clients map[string]*client
	mu      sync.Mutex
}

var rooms = struct {
	sync.Mutex
	items map[string]*room
}{items: make(map[string]*room)}

func main() {
	port := flag.String("port", "8080", "server port")
	flag.Parse()

	if err := os.MkdirAll("data", 0755); err != nil {
		log.Fatal(err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/api/save", saveHandler)
	mux.HandleFunc("/api/load", loadHandler)
	mux.HandleFunc("/api/scores", scoresHandler)
	mux.HandleFunc("/ws", websocketHandler)
	mux.Handle("/", http.FileServer(http.Dir("public")))

	addr := ":" + *port
	log.Printf("Bomberman is running on http://localhost%s", addr)
	log.Printf("LAN address: http://%s%s", localIP(), addr)
	log.Fatal(http.ListenAndServe(addr, mux))
}

func scoresHandler(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeScores(w)
	case http.MethodPost:
		addScore(w, r)
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func writeScores(w http.ResponseWriter) {
	scores, err := readScores()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(rankScores(scores))
}

func addScore(w http.ResponseWriter, r *http.Request) {
	defer r.Body.Close()
	var entry scoreEntry
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&entry); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	entry.Name = strings.TrimSpace(entry.Name)
	if entry.Name == "" {
		entry.Name = "Player"
	}
	if len(entry.Name) > 18 {
		entry.Name = entry.Name[:18]
	}
	if entry.Score < 0 {
		entry.Score = 0
	}
	if entry.Time == "" {
		entry.Time = "00:00"
	}
	entry.CreatedAt = time.Now().UTC().Format(time.RFC3339)

	scores, err := readScores()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	scores = append(scores, entry)
	scores = rankScores(scores)
	if err := writeScoresFile(scores); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(scores)
}

func readScores() ([]scoreEntry, error) {
	data, err := os.ReadFile(scoresPath)
	if errors.Is(err, os.ErrNotExist) {
		return []scoreEntry{}, nil
	}
	if err != nil {
		return nil, err
	}
	var scores []scoreEntry
	if len(data) == 0 {
		return []scoreEntry{}, nil
	}
	if err := json.Unmarshal(data, &scores); err != nil {
		return nil, err
	}
	return rankScores(scores), nil
}

func writeScoresFile(scores []scoreEntry) error {
	data, err := json.MarshalIndent(rankScores(scores), "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(scoresPath, data, 0644)
}

func rankScores(scores []scoreEntry) []scoreEntry {
	sortScores(scores)
	for i := range scores {
		scores[i].Rank = i + 1
	}
	return scores
}

func sortScores(scores []scoreEntry) {
	for i := 1; i < len(scores); i++ {
		current := scores[i]
		j := i - 1
		for j >= 0 && (scores[j].Score < current.Score || (scores[j].Score == current.Score && scores[j].Time > current.Time)) {
			scores[j+1] = scores[j]
			j--
		}
		scores[j+1] = current
	}
}

func saveHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	defer r.Body.Close()
	body, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if !json.Valid(body) {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	if err := os.WriteFile(savePath, body, 0644); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write([]byte(`{"ok":true}`))
}

func loadHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	data, err := os.ReadFile(savePath)
	if errors.Is(err, os.ErrNotExist) {
		http.Error(w, "no save file", http.StatusNotFound)
		return
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(data)
}

func websocketHandler(w http.ResponseWriter, r *http.Request) {
	key := r.Header.Get("Sec-WebSocket-Key")
	if key == "" || !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
		http.Error(w, "expected websocket upgrade", http.StatusBadRequest)
		return
	}

	hijacker, ok := w.(http.Hijacker)
	if !ok {
		http.Error(w, "websocket unsupported", http.StatusInternalServerError)
		return
	}
	netConn, rw, err := hijacker.Hijack()
	if err != nil {
		return
	}

	accept := websocketAccept(key)
	response := "HTTP/1.1 101 Switching Protocols\r\n" +
		"Upgrade: websocket\r\n" +
		"Connection: Upgrade\r\n" +
		"Sec-WebSocket-Accept: " + accept + "\r\n\r\n"
	if _, err := rw.WriteString(response); err != nil {
		_ = netConn.Close()
		return
	}
	if err := rw.Flush(); err != nil {
		_ = netConn.Close()
		return
	}

	roomID := strings.TrimSpace(r.URL.Query().Get("room"))
	if roomID == "" {
		roomID = "room-" + randomID(4)
	}
	ws := &wsConn{conn: netConn, reader: bufio.NewReader(netConn), writer: bufio.NewWriter(netConn)}
	c := &client{id: randomID(8), conn: ws, send: make(chan []byte, 32)}
	c.room = getRoom(roomID)
	addClient(c)

	joined, _ := json.Marshal(message{Type: "joined", Room: roomID, Client: c.id})
	c.send <- joined
	broadcast(c.room, message{Type: "peer", Room: roomID, Client: c.id}, c.id)

	go c.writeLoop()
	c.readLoop()
}

func getRoom(id string) *room {
	rooms.Lock()
	defer rooms.Unlock()
	if existing, ok := rooms.items[id]; ok {
		return existing
	}
	next := &room{id: id, clients: make(map[string]*client)}
	rooms.items[id] = next
	return next
}

func addClient(c *client) {
	c.room.mu.Lock()
	c.room.clients[c.id] = c
	c.room.mu.Unlock()
}

func removeClient(c *client) {
	c.room.mu.Lock()
	delete(c.room.clients, c.id)
	empty := len(c.room.clients) == 0
	c.room.mu.Unlock()
	close(c.send)
	_ = c.conn.Close()
	broadcast(c.room, message{Type: "leave", Room: c.room.id, Client: c.id}, c.id)

	if empty {
		rooms.Lock()
		delete(rooms.items, c.room.id)
		rooms.Unlock()
	}
}

func (c *client) readLoop() {
	defer removeClient(c)
	for {
		payload, err := c.conn.ReadMessage()
		if err != nil {
			return
		}
		var msg message
		if err := json.Unmarshal(payload, &msg); err != nil {
			continue
		}
		msg.Room = c.room.id
		msg.Client = c.id
		broadcast(c.room, msg, c.id)
	}
}

func (c *client) writeLoop() {
	for payload := range c.send {
		if err := c.conn.WriteMessage(payload); err != nil {
			return
		}
	}
}

func broadcast(r *room, msg message, except string) {
	payload, err := json.Marshal(msg)
	if err != nil {
		return
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	for id, c := range r.clients {
		if id == except {
			continue
		}
		select {
		case c.send <- payload:
		default:
		}
	}
}

type wsConn struct {
	conn   net.Conn
	reader *bufio.Reader
	writer *bufio.Writer
	mu     sync.Mutex
}

func (w *wsConn) ReadMessage() ([]byte, error) {
	b1, err := w.reader.ReadByte()
	if err != nil {
		return nil, err
	}
	b2, err := w.reader.ReadByte()
	if err != nil {
		return nil, err
	}

	opcode := b1 & 0x0f
	if opcode == 0x8 {
		return nil, io.EOF
	}
	masked := b2&0x80 != 0
	length := int64(b2 & 0x7f)
	if length == 126 {
		buf := make([]byte, 2)
		if _, err := io.ReadFull(w.reader, buf); err != nil {
			return nil, err
		}
		length = int64(buf[0])<<8 | int64(buf[1])
	} else if length == 127 {
		buf := make([]byte, 8)
		if _, err := io.ReadFull(w.reader, buf); err != nil {
			return nil, err
		}
		for _, b := range buf {
			length = length<<8 | int64(b)
		}
	}
	if length > 1<<20 {
		return nil, fmt.Errorf("websocket frame too large")
	}

	var mask [4]byte
	if masked {
		if _, err := io.ReadFull(w.reader, mask[:]); err != nil {
			return nil, err
		}
	}

	payload := make([]byte, length)
	if _, err := io.ReadFull(w.reader, payload); err != nil {
		return nil, err
	}
	if masked {
		for i := range payload {
			payload[i] ^= mask[i%4]
		}
	}
	return payload, nil
}

func (w *wsConn) WriteMessage(payload []byte) error {
	w.mu.Lock()
	defer w.mu.Unlock()

	header := []byte{0x81}
	size := len(payload)
	switch {
	case size < 126:
		header = append(header, byte(size))
	case size <= 65535:
		header = append(header, 126, byte(size>>8), byte(size))
	default:
		header = append(header, 127, 0, 0, 0, 0, byte(size>>24), byte(size>>16), byte(size>>8), byte(size))
	}
	if _, err := w.writer.Write(header); err != nil {
		return err
	}
	if _, err := w.writer.Write(payload); err != nil {
		return err
	}
	return w.writer.Flush()
}

func (w *wsConn) Close() error {
	return w.conn.Close()
}

func websocketAccept(key string) string {
	const guid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
	sum := sha1.Sum([]byte(key + guid))
	return base64.StdEncoding.EncodeToString(sum[:])
}

func randomID(size int) string {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	r := rand.New(rand.NewSource(time.Now().UnixNano()))
	var b strings.Builder
	for i := 0; i < size; i++ {
		b.WriteByte(alphabet[r.Intn(len(alphabet))])
	}
	return b.String()
}

func localIP() string {
	ifaces, err := net.Interfaces()
	if err != nil {
		return "localhost"
	}
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			ipNet, ok := addr.(*net.IPNet)
			if !ok {
				continue
			}
			ip := ipNet.IP.To4()
			if ip != nil {
				return ip.String()
			}
		}
	}
	return filepath.Clean("localhost")
}
