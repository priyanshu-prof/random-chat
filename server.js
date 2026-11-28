
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

const PORT = process.env.PORT || 3000;

const SEARCH_TIMEOUT = 15000;
const MATCHMAKING_DELAY = 1000;
const REMATCH_COOLDOWN = 3000;

// ------------------------------------------
// STATIC FILES
// ------------------------------------------

app.use(express.static(path.join(__dirname, "public")));

// ------------------------------------------
// SERVER STATE
// ------------------------------------------

const profiles = new Map();
const waitingUsers = new Map();
const activePartners = new Map();
const searchTimers = new Map();
const recentPairs = new Map();

// Tracks messages sent by each user until they are seen.
const pendingMessages = new Map();

// Tracks typing status.
const typingStates = new Map();

let sequence = 0;
let searchSequence = 0;
let matchmakingTimer = null;

// ------------------------------------------
// HELPER FUNCTIONS
// ------------------------------------------

function pairKey(id1, id2) {
    return [id1, id2].sort().join(":");
}


function validProfile(profile) {
    if (!profile || typeof profile !== "object") {
        return false;
    }

    const name = String(profile.name || "").trim();
    const gender = String(profile.gender || "");
    const browserId = String(profile.browserId || "");

    return (
        name.length >= 1 &&
        name.length <= 25 &&
        /^[\p{L}\p{M} ]+$/u.test(name) &&
        ["Male", "Female", "Other"].includes(gender) &&
        /^[a-f0-9-]{36}$/i.test(browserId)
    );
}

function getPartnerProfile(socketId) {
    const profile = profiles.get(socketId);

    if (!profile) {
        return {
            name: "Stranger",
            gender: "Other"
        };
    }

    return {
        name: profile.name,
        gender: profile.gender
    };
}

function removeFromQueue(socketId) {
    waitingUsers.delete(socketId);
}

function clearSearchTimer(socketId) {
    const timer = searchTimers.get(socketId);

    if (timer) {
        clearTimeout(timer);
    }

    searchTimers.delete(socketId);
}

function clearChatState(socketId) {
    pendingMessages.delete(socketId);
    typingStates.delete(socketId);
}
// ------------------------------------------
// ONLINE USER COUNT
// ------------------------------------------

function broadcastOnlineCount() {

    const onlineCount = io.sockets.sockets.size;

    io.emit("onlineCount", onlineCount);

}
// ------------------------------------------
// RECENT PAIR PROTECTION
// ------------------------------------------

function isCoolingDown(id1, id2) {
    const key = pairKey(id1, id2);
    const expiry = recentPairs.get(key);

    if (!expiry) return false;

    if (Date.now() >= expiry) {
        recentPairs.delete(key);
        return false;
    }

    return true;
}

// ------------------------------------------
// FIND BEST MATCH
// ------------------------------------------

function findClosestPair() {
    const users = [...waitingUsers.entries()];

    let bestPair = null;
    let smallestDifference = Infinity;

    const now = Date.now();

    for (let i = 0; i < users.length; i++) {
        for (let j = i + 1; j < users.length; j++) {

            const [id1, user1] = users[i];
            const [id2, user2] = users[j];

            if (id1 === id2) continue;

            if (
                user1.eligibleAt > now ||
                user2.eligibleAt > now
            ) {
                continue;
            }

            const profile1 = profiles.get(id1);
            const profile2 = profiles.get(id2);

            if (!profile1 || !profile2) continue;

            // Prevent matching two tabs from the same browser.
            if (profile1.browserId === profile2.browserId) {
                continue;
            }

            if (isCoolingDown(id1, id2)) {
                continue;
            }

            const difference = Math.abs(
                user1.connectedAt - user2.connectedAt
            );

            if (difference < smallestDifference) {
                smallestDifference = difference;

                bestPair = {
                    id1,
                    id2,
                    user1,
                    user2
                };
            }
        }
    }

    return bestPair;
}

// ------------------------------------------
// SCHEDULE MATCHMAKING
// ------------------------------------------

function scheduleMatchmaking() {

    if (matchmakingTimer) {
        clearTimeout(matchmakingTimer);
        matchmakingTimer = null;
    }

    const users = [...waitingUsers.entries()];

    let earliestTime = Infinity;
    const now = Date.now();

    for (let i = 0; i < users.length; i++) {
        for (let j = i + 1; j < users.length; j++) {

            const [id1, user1] = users[i];
            const [id2, user2] = users[j];

            const profile1 = profiles.get(id1);
            const profile2 = profiles.get(id2);

            if (!profile1 || !profile2) continue;

            if (profile1.browserId === profile2.browserId) {
                continue;
            }

            let readyAt = Math.max(
                user1.eligibleAt,
                user2.eligibleAt
            );

            const key = pairKey(id1, id2);
            const expiry = recentPairs.get(key);

            if (expiry) {
                if (expiry <= now) {
                    recentPairs.delete(key);
                } else {
                    readyAt = Math.max(readyAt, expiry);
                }
            }

            earliestTime = Math.min(earliestTime, readyAt);
        }
    }

    if (earliestTime === Infinity) {
        return;
    }

    matchmakingTimer = setTimeout(() => {
        matchmakingTimer = null;
        matchWaitingUsers();
    }, Math.max(0, earliestTime - Date.now()));
}

// ------------------------------------------
// MATCH WAITING USERS
// ------------------------------------------

function matchWaitingUsers() {

    while (true) {

        const pair = findClosestPair();

        if (!pair) break;

        const { id1, id2 } = pair;

        const socket1 = io.sockets.sockets.get(id1);
        const socket2 = io.sockets.sockets.get(id2);

        if (!socket1 || !socket2) {

            if (!socket1) {
                waitingUsers.delete(id1);
                clearSearchTimer(id1);
            }

            if (!socket2) {
                waitingUsers.delete(id2);
                clearSearchTimer(id2);
            }

            continue;
        }

        const profile1 = profiles.get(id1);
        const profile2 = profiles.get(id2);

        if (!profile1 || !profile2) {
            waitingUsers.delete(id1);
            waitingUsers.delete(id2);

            clearSearchTimer(id1);
            clearSearchTimer(id2);

            continue;
        }

        waitingUsers.delete(id1);
        waitingUsers.delete(id2);

        clearSearchTimer(id1);
        clearSearchTimer(id2);

        activePartners.set(id1, id2);
        activePartners.set(id2, id1);

        pendingMessages.set(id1, new Set());
        pendingMessages.set(id2, new Set());

        typingStates.set(id1, false);
        typingStates.set(id2, false);

        socket1.emit("matched", {
            searchId: pair.user1.searchId,
            partner: getPartnerProfile(id2)
        });

        socket2.emit("matched", {
            searchId: pair.user2.searchId,
            partner: getPartnerProfile(id1)
        });

        console.log(
            "Matched:",
            profile1.name,
            "<->",
            profile2.name
        );
    }

    scheduleMatchmaking();
}

// ------------------------------------------
// ADD USER TO WAITING QUEUE
// ------------------------------------------

function addToQueue(socket) {

    const socketId = socket.id;
    const profile = profiles.get(socketId);

    if (!profile) {
        socket.emit(
            "appError",
            "Please create your profile first."
        );
        return;
    }

    if (
        activePartners.has(socketId) ||
        waitingUsers.has(socketId)
    ) {
        return;
    }

    const searchId = ++searchSequence;
    const connectedAt = Date.now();

    waitingUsers.set(socketId, {
        connectedAt,
        eligibleAt: connectedAt + MATCHMAKING_DELAY,
        sequence: ++sequence,
        searchId
    });

    console.log(
        "Waiting:",
        profile.name,
        "| Search ID:",
        searchId
    );

    socket.emit("searchStarted", {
        searchId,
        duration: SEARCH_TIMEOUT
    });

    const timer = setTimeout(() => {

        const waitingUser = waitingUsers.get(socketId);

        if (
            !waitingUser ||
            waitingUser.searchId !== searchId
        ) {
            return;
        }

        waitingUsers.delete(socketId);
        searchTimers.delete(socketId);

        socket.emit("searchTimeout", {
            searchId
        });

        console.log(
            "Search timed out:",
            profile.name,
            "| Search ID:",
            searchId
        );

        matchWaitingUsers();

    }, SEARCH_TIMEOUT);

    searchTimers.set(socketId, timer);

    scheduleMatchmaking();
}

// ------------------------------------------
// END CHAT
// ------------------------------------------

function endChat(socketId, reason = "next") {

    const partnerId = activePartners.get(socketId);

    if (!partnerId) return;

    const currentSocket = io.sockets.sockets.get(socketId);
    const partnerSocket = io.sockets.sockets.get(partnerId);

    const leavingName =
        profiles.get(socketId)?.name || "Stranger";

    activePartners.delete(socketId);
    activePartners.delete(partnerId);

    recentPairs.set(
        pairKey(socketId, partnerId),
        Date.now() + REMATCH_COOLDOWN
    );

    // Reset typing indicator for the other person.
    if (partnerSocket) {
        partnerSocket.emit("partnerTyping", {
            isTyping: false,
            name: leavingName
        });
    }

    clearChatState(socketId);
    clearChatState(partnerId);

    if (partnerSocket) {
        partnerSocket.emit("partnerLeft", {
            reason
        });
    }

    if (currentSocket) {
        currentSocket.emit("chatEnded", {
            reason
        });
    }

    console.log(
        "Chat ended:",
        socketId,
        "<->",
        partnerId,
        "| Reason:",
        reason
    );

    matchWaitingUsers();
}

// ------------------------------------------
// SOCKET CONNECTION
// ------------------------------------------

io.on("connection", (socket) => {

    console.log("Connected:", socket.id);

    // --------------------------------------
    // SAVE PROFILE
    // --------------------------------------

    socket.on("setProfile", (profile) => {

        if (!validProfile(profile)) {
            socket.emit(
                "appError",
                "Please enter a valid name and select a gender."
            );
            return;
        }

        const cleanProfile = {
            name: String(profile.name).trim(),
            gender: profile.gender,
            browserId: String(profile.browserId)
        };

        profiles.set(socket.id, cleanProfile);

        socket.emit("profileSaved", {
            name: cleanProfile.name,
            gender: cleanProfile.gender
        });

        console.log(
            "Profile saved:",
            cleanProfile.name,
            socket.id
        );
        // Send updated count when someone connects.
broadcastOnlineCount();
    });

    // --------------------------------------
    // START SEARCH
    // --------------------------------------

    socket.on("connectUser", () => {
        addToQueue(socket);
        // Send updated count when someone disconnects.
        broadcastOnlineCount();
    });

    // --------------------------------------
    // CANCEL SEARCH
    // --------------------------------------

    socket.on("cancelSearch", () => {

        const search = waitingUsers.get(socket.id);

        removeFromQueue(socket.id);
        clearSearchTimer(socket.id);

        socket.emit("searchCancelled", {
            searchId: search?.searchId ?? null
        });

        console.log(
            "Search cancelled:",
            socket.id,
            "| Search ID:",
            search?.searchId ?? "none"
        );

        matchWaitingUsers();
    });

    // --------------------------------------
    // SEND MESSAGE
    // --------------------------------------

    socket.on("sendMessage", (data) => {

        const partnerId = activePartners.get(socket.id);

        if (!partnerId) return;

        if (
            !data ||
            typeof data.text !== "string" ||
            typeof data.messageId !== "string"
        ) {
            return;
        }

        const cleanMessage = data.text.trim();
        const messageId = data.messageId;

        if (
            !cleanMessage ||
            cleanMessage.length > 2000 ||
            messageId.length < 1 ||
            messageId.length > 100
        ) {
            return;
        }

        const partnerSocket = io.sockets.sockets.get(partnerId);

        if (!partnerSocket) {
            endChat(socket.id, "disconnect");
            return;
        }

        const sentMessages = pendingMessages.get(socket.id);

        if (!sentMessages) return;

        // Avoid duplicate message IDs.
        if (sentMessages.has(messageId)) return;

        // Limit unacknowledged message tracking.
        if (sentMessages.size >= 500) return;

        sentMessages.add(messageId);

        partnerSocket.emit("chatMessage", {
            text: cleanMessage,
            messageId,
            sender: getPartnerProfile(socket.id).name,
            timestamp: Date.now()
        });

        // The server has accepted and relayed the message.
        socket.emit("messageDelivered", {
            messageId
        });
    });

    // --------------------------------------
    // MESSAGE SEEN
    // --------------------------------------

    socket.on("messageSeen", (data) => {

        const senderId = activePartners.get(socket.id);

        if (!senderId) return;

        if (
            !data ||
            typeof data.messageId !== "string"
        ) {
            return;
        }

        const senderMessages = pendingMessages.get(senderId);

        if (!senderMessages) return;

        // Only acknowledge messages actually sent by this partner.
        if (!senderMessages.has(data.messageId)) {
            return;
        }

        senderMessages.delete(data.messageId);

        const senderSocket = io.sockets.sockets.get(senderId);

        if (senderSocket) {
            senderSocket.emit("messageSeen", {
                messageId: data.messageId
            });
        }
    });

    // --------------------------------------
    // TYPING INDICATOR
    // --------------------------------------

    socket.on("typing", (isTyping) => {

        const partnerId = activePartners.get(socket.id);

        if (!partnerId) return;

        const partnerSocket = io.sockets.sockets.get(partnerId);

        if (!partnerSocket) return;

        const typing = isTyping === true;

        typingStates.set(socket.id, typing);

        const profile = profiles.get(socket.id);

        partnerSocket.emit("partnerTyping", {
            isTyping: typing,
            name: profile?.name || "Stranger"
        });
    });

    // --------------------------------------
    // LEAVE CHAT / NEXT
    // --------------------------------------

    socket.on("leaveChat", () => {
        endChat(socket.id, "next");
    });

    // --------------------------------------
    // DISCONNECT
    // --------------------------------------

    socket.on("disconnect", (reason) => {

        console.log(
            "Disconnected:",
            socket.id,
            "| Reason:",
            reason
        );

        removeFromQueue(socket.id);
        clearSearchTimer(socket.id);

        endChat(socket.id, "disconnect");

        clearChatState(socket.id);
        profiles.delete(socket.id);

        matchWaitingUsers();
    });
});

// ------------------------------------------
// SERVER START
// ------------------------------------------

server.listen(PORT, "0.0.0.0", () => {

    console.log("--------------------------------");
    console.log("StrangerChat server started");
    console.log(`Port: ${PORT}`);
    console.log(`Local: http://localhost:${PORT}`);
    console.log("--------------------------------");

});
