
const socket = io();

// ------------------------------------------
// ELEMENTS
// ------------------------------------------

const profileSection = document.getElementById("profileSection");
const searchSection = document.getElementById("searchSection");
const chatSection = document.getElementById("chatSection");

const profileForm = document.getElementById("profileForm");
const usernameInput = document.getElementById("username");
const genderInput = document.getElementById("gender");
const profileError = document.getElementById("profileError");
const profileSubmitBtn = document.getElementById("profileSubmitBtn");
const onlineCountElement =
    document.getElementById("onlineCount");
const savedName = document.getElementById("savedName");
const savedGender = document.getElementById("savedGender");
const profileAvatar = document.getElementById("profileAvatar");
const editProfileBtn = document.getElementById("editProfileBtn");

const statusTitle = document.getElementById("statusTitle");
const statusMessage = document.getElementById("statusMessage");

const searchAnimation = document.getElementById("searchAnimation");
const searchTimer = document.getElementById("searchTimer");
const timerSeconds = document.getElementById("timerSeconds");
const timerProgress = document.getElementById("timerProgress");

const connectBtn = document.getElementById("connectBtn");
const cancelBtn = document.getElementById("cancelBtn");

const noUserFound = document.getElementById("noUserFound");
const retryBtn = document.getElementById("retryBtn");

const partnerName = document.getElementById("partnerName");
const partnerAvatar = document.getElementById("partnerAvatar");
const nextBtn = document.getElementById("nextBtn");

const messages = document.getElementById("messages");
const messageForm = document.getElementById("messageForm");
const messageInput = document.getElementById("messageInput");
const sendBtn = document.getElementById("sendBtn");

// ------------------------------------------
// CONSTANTS
// ------------------------------------------

const SEARCH_DURATION = 15;
const CIRCLE_CIRCUMFERENCE = 2 * Math.PI * 44;

// ------------------------------------------
// BROWSER IDENTITY
// ------------------------------------------

function getBrowserId() {

    let id = localStorage.getItem("randomChatBrowserId");

    if (!id) {

        if (typeof crypto.randomUUID === "function") {
            id = crypto.randomUUID();
        } else {
            id = "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(
                /[xy]/g,
                function (c) {
                    const r = Math.random() * 16 | 0;
                    const v = c === "x" ? r : (r & 0x3 | 0x8);
                    return v.toString(16);
                }
            );
        }

        localStorage.setItem("randomChatBrowserId", id);
    }

    return id;
}

const browserId = getBrowserId();

// ------------------------------------------
// STATE
// ------------------------------------------

let myProfile = null;

let isSearching = false;
let isInChat = false;

let profileSubmissionPending = false;
let reconnecting = false;

let countdownInterval = null;
let searchDeadline = 0;

let autoSearchTimeout = null;
let autoSearchPending = false;

let currentSearchId = null;
let suppressAutoSearch = false;

// Typing state.
let typingStopTimeout = null;
let isTypingSent = false;

// Messages waiting for a seen receipt.
const pendingSeenMessages = new Set();

// ------------------------------------------
// TYPING INDICATOR ELEMENT
// ------------------------------------------

const typingIndicator = document.createElement("div");

typingIndicator.className = "typing-indicator";
typingIndicator.textContent = "";
typingIndicator.style.display = "none";

function ensureTypingIndicator() {

    if (!messages.contains(typingIndicator)) {
        messages.appendChild(typingIndicator);
    }
}

// ------------------------------------------
// SCREEN MANAGEMENT
// ------------------------------------------

function showScreen(screen) {

    profileSection.classList.add("hidden");
    searchSection.classList.add("hidden");
    chatSection.classList.add("hidden");

    screen.classList.remove("hidden");
}

function showProfileScreen() {
    showScreen(profileSection);
}

function showSearchScreen() {
    showScreen(searchSection);
}

function showChatScreen() {
    showScreen(chatSection);
}

// ------------------------------------------
// PROFILE VALIDATION
// ------------------------------------------

function isValidName(name) {

    return (
        name.length >= 1 &&
        name.length <= 25 &&
        /^[\p{L}\p{M} ]+$/u.test(name)
    );
}

function validGender(gender) {
    return ["Male", "Female", "Other"].includes(gender);
}

// ------------------------------------------
// PROFILE DISPLAY
// ------------------------------------------

function updateProfileDisplay() {

    if (!myProfile) return;

    savedName.textContent = myProfile.name;
    savedGender.textContent = myProfile.gender;

    profileAvatar.textContent =
        myProfile.name.charAt(0).toUpperCase();
}

function saveProfileLocally(profile) {

    myProfile = profile;

    localStorage.setItem(
        "randomChatProfile",
        JSON.stringify(profile)
    );

    updateProfileDisplay();
}

// ------------------------------------------
// PROFILE SUBMISSION
// ------------------------------------------

profileForm.addEventListener("submit", (event) => {

    event.preventDefault();

    const name = usernameInput.value.trim();
    const gender = genderInput.value;

    profileError.textContent = "";

    if (!isValidName(name)) {
        profileError.textContent =
            "Enter a name using letters and spaces only.";
        return;
    }

    if (!validGender(gender)) {
        profileError.textContent =
            "Please select your gender.";
        return;
    }

    if (!socket.connected) {
        profileError.textContent =
            "Server connection unavailable. Please try again.";
        return;
    }

    myProfile = { name, gender };

    saveProfileLocally(myProfile);

    profileSubmissionPending = true;
    profileSubmitBtn.disabled = true;

    socket.emit("setProfile", {
        ...myProfile,
        browserId
    });
});

// ------------------------------------------
// RESET CHAT FEATURES
// ------------------------------------------

function resetChatFeatures() {

    stopTyping();

    clearTimeout(typingStopTimeout);
    typingStopTimeout = null;

    isTypingSent = false;

    pendingSeenMessages.clear();

    typingIndicator.style.display = "none";
    typingIndicator.textContent = "";
}

// ------------------------------------------
// PROFILE EDIT
// ------------------------------------------

editProfileBtn.addEventListener("click", () => {

    suppressAutoSearch = true;

    resetChatFeatures();

    stopCountdown();

    clearTimeout(autoSearchTimeout);
    autoSearchPending = false;

    if (isSearching) {
        socket.emit("cancelSearch");
    }

    if (isInChat) {
        socket.emit("leaveChat");
    }

    isSearching = false;
    isInChat = false;
    currentSearchId = null;

    usernameInput.value = myProfile?.name || "";
    genderInput.value = myProfile?.gender || "";

    profileError.textContent = "";

    showProfileScreen();
});

// ------------------------------------------
// COUNTDOWN
// ------------------------------------------

function startCountdown() {

    stopCountdown();

    searchDeadline = Date.now() + SEARCH_DURATION * 1000;

    timerProgress.style.strokeDasharray =
        CIRCLE_CIRCUMFERENCE;

    timerProgress.style.strokeDashoffset = 0;

    function updateTimer() {

        const remaining = Math.max(
            0,
            searchDeadline - Date.now()
        );

        const seconds = Math.ceil(remaining / 1000);

        timerSeconds.textContent = seconds;

        const elapsed =
            1 - remaining / (SEARCH_DURATION * 1000);

        timerProgress.style.strokeDashoffset =
            CIRCLE_CIRCUMFERENCE * elapsed;

        if (remaining <= 0) {
            stopCountdown();
        }
    }

    updateTimer();

    countdownInterval = setInterval(updateTimer, 100);
}

function stopCountdown() {

    if (countdownInterval) {
        clearInterval(countdownInterval);
        countdownInterval = null;
    }
}

// ------------------------------------------
// SEARCH UI
// ------------------------------------------

function setReadyUI() {

    stopCountdown();

    noUserFound.classList.add("hidden");

    statusTitle.textContent =
        "Ready to meet someone?";

    statusMessage.textContent =
        "Connect and we'll find someone who's waiting to chat.";

    connectBtn.classList.remove("hidden");
    cancelBtn.classList.add("hidden");

    searchAnimation.classList.remove("hidden");
    searchTimer.classList.add("hidden");

    connectBtn.disabled = false;
    cancelBtn.disabled = false;

    connectBtn.innerHTML =
        'Start chatting <span>→</span>';
}

function setSearchingUI() {

    noUserFound.classList.add("hidden");

    statusTitle.textContent =
        "Looking for someone...";

    statusMessage.textContent =
        "Finding someone who is ready to have a conversation.";

    connectBtn.classList.add("hidden");
    cancelBtn.classList.remove("hidden");

    cancelBtn.disabled = false;

    searchAnimation.classList.remove("hidden");
    searchTimer.classList.remove("hidden");

    startCountdown();
}

function setNoUserFoundUI() {

    stopCountdown();

    isSearching = false;
    isInChat = false;

    currentSearchId = null;

    statusTitle.textContent =
        "No connection found";

    statusMessage.textContent =
        "Your next conversation is still waiting to happen.";

    searchAnimation.classList.add("hidden");
    searchTimer.classList.add("hidden");

    connectBtn.classList.add("hidden");
    cancelBtn.classList.add("hidden");

    noUserFound.classList.remove("hidden");
}

// ------------------------------------------
// START SEARCH
// ------------------------------------------

function beginSearch() {

    if (!myProfile || !socket.connected) {

        statusTitle.textContent =
            "Unable to connect";

        statusMessage.textContent =
            "Please check your internet connection and try again.";

        return;
    }

    if (isSearching || isInChat || autoSearchPending) {
        return;
    }

    clearTimeout(autoSearchTimeout);
    autoSearchPending = false;

    resetChatFeatures();

    isSearching = true;
    isInChat = false;

    currentSearchId = null;

    showSearchScreen();
    setSearchingUI();

    socket.emit("connectUser");
}

// ------------------------------------------
// SEARCH BUTTONS
// ------------------------------------------

connectBtn.addEventListener("click", () => {
    beginSearch();
});

retryBtn.addEventListener("click", () => {

    noUserFound.classList.add("hidden");

    beginSearch();
});

// ------------------------------------------
// CANCEL SEARCH
// ------------------------------------------

cancelBtn.addEventListener("click", () => {

    if (!isSearching) return;

    // Wait for the server's cancellation confirmation.
    // This prevents a new search from starting before
    // the previous search has actually been cancelled.

    cancelBtn.disabled = true;
    cancelBtn.textContent = "Cancelling...";

    socket.emit("cancelSearch");
});

// ------------------------------------------
// SEARCH STARTED
// ------------------------------------------

socket.on("searchStarted", (data) => {

    if (!isSearching) {
        console.log("Ignoring old searchStarted event:", data);
        return;
    }

    if (data?.searchId) {

        currentSearchId = data.searchId;

        console.log(
            "Search started:",
            currentSearchId
        );
    }
});

// ------------------------------------------
// SEARCH CANCELLED
// ------------------------------------------

socket.on("searchCancelled", (data) => {

    if (
        !data?.searchId ||
        data.searchId !== currentSearchId
    ) {
        console.log(
            "Ignoring old searchCancelled event:",
            data
        );
        return;
    }

    stopCountdown();

    isSearching = false;
    currentSearchId = null;

    if (!isInChat) {
        setReadyUI();
    }
});

// ------------------------------------------
// SEARCH TIMEOUT
// ------------------------------------------

socket.on("searchTimeout", (data) => {

    if (!isSearching) return;

    if (
        !currentSearchId ||
        !data?.searchId ||
        currentSearchId !== data.searchId
    ) {
        console.log(
            "Ignoring old searchTimeout event:",
            data
        );
        return;
    }

    setNoUserFoundUI();
});

// ------------------------------------------
// MATCH FOUND
// ------------------------------------------

socket.on("matched", (data) => {

    console.log(
        "Matched event received:",
        data,
        "| Current search:",
        currentSearchId
    );

    if (!data?.partner) return;

    if (
        !isSearching ||
        !currentSearchId ||
        data.searchId !== currentSearchId
    ) {
        console.warn(
            "Ignoring stale match event:",
            data
        );
        return;
    }

    stopCountdown();

    clearTimeout(autoSearchTimeout);
    autoSearchPending = false;

    resetChatFeatures();

    isSearching = false;
    isInChat = true;

    currentSearchId = null;

    const partner = data.partner;

    partnerName.textContent =
        partner.name || "Stranger";

    partnerAvatar.textContent =
        (partner.name || "S").charAt(0).toUpperCase();

    messages.innerHTML = "";

    ensureTypingIndicator();

    addSystemMessage("You're connected! Say hello.");

    showChatScreen();

    messageInput.value = "";
    messageInput.disabled = false;

    sendBtn.disabled = false;
    nextBtn.disabled = false;

    messageInput.focus();
});

// ------------------------------------------
// MESSAGE HELPERS
// ------------------------------------------

function formatTime(timestamp) {

    return new Date(timestamp).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit"
    });
}

function addSystemMessage(text) {

    ensureTypingIndicator();

    const element = document.createElement("div");

    element.className = "system-message";
    element.textContent = text;

    messages.insertBefore(element, typingIndicator);

    messages.scrollTop = messages.scrollHeight;
}

function generateMessageId() {

    if (
        typeof crypto !== "undefined" &&
        typeof crypto.randomUUID === "function"
    ) {
        return crypto.randomUUID();
    }

    return (
        Date.now().toString(36) +
        Math.random().toString(36).substring(2)
    );
}

function addMessage(
    text,
    type,
    timestamp = Date.now(),
    messageId = null
) {

    ensureTypingIndicator();

    const message = document.createElement("div");

    message.className = `message ${type}`;

    if (messageId) {
        message.dataset.messageId = messageId;
    }

    const messageText = document.createElement("div");

    messageText.className = "message-text";
    messageText.textContent = text;

    const time = document.createElement("span");

    time.className = "message-time";
    time.textContent = formatTime(timestamp);

    message.appendChild(messageText);
    message.appendChild(time);

    // Status is displayed only on our own messages.
    if (type === "mine") {

        const status = document.createElement("span");

        status.className = "message-status";
        status.textContent = "Sending...";

        message.appendChild(status);
    }

    messages.insertBefore(message, typingIndicator);

    messages.scrollTop = messages.scrollHeight;

    return message;
}

// ------------------------------------------
// SEND MESSAGE
// ------------------------------------------

messageForm.addEventListener("submit", (event) => {

    event.preventDefault();

    if (!isInChat || !socket.connected) return;

    const text = messageInput.value.trim();

    if (!text || text.length > 2000) return;

    const messageId = generateMessageId();

    // Display the message immediately.
    addMessage(
        text,
        "mine",
        Date.now(),
        messageId
    );

    // Send the message and its unique ID.
    socket.emit("sendMessage", {
        text,
        messageId
    });

    messageInput.value = "";
    messageInput.focus();

    stopTyping();
});
// ------------------------------------------
// REAL-TIME ONLINE COUNT
// ------------------------------------------

socket.on("onlineCount", (count) => {

    onlineCountElement.textContent =
        `${count} online`;

});
// ------------------------------------------
// MESSAGE DELIVERED
// ------------------------------------------

socket.on("messageDelivered", (data) => {

    if (!data?.messageId) return;

    const message = messages.querySelector(
        `.message[data-message-id="${CSS.escape(data.messageId)}"]`
    );

    if (!message) return;

    const status = message.querySelector(".message-status");

    if (status) {
        status.textContent = "Sent";
    }
});

// ------------------------------------------
// RECEIVE MESSAGE
// ------------------------------------------

socket.on("chatMessage", (data) => {

    if (!isInChat) return;

    if (
        !data ||
        typeof data.text !== "string" ||
        typeof data.messageId !== "string"
    ) {
        return;
    }

    addMessage(
        data.text,
        "theirs",
        data.timestamp || Date.now(),
        data.messageId
    );

    // Stop showing the other person's typing indicator
    // after their message arrives.
    typingIndicator.style.display = "none";

    // Send a seen receipt only when the chat is visible
    // and the browser window is focused.
    markMessageSeen(data.messageId);
});

// ------------------------------------------
// MARK MESSAGE AS SEEN
// ------------------------------------------

function markMessageSeen(messageId) {

    if (!isInChat || !messageId) return;

    if (
        document.visibilityState === "visible" &&
        document.hasFocus() &&
        socket.connected
    ) {
        socket.emit("messageSeen", {
            messageId
        });
    } else {
        pendingSeenMessages.add(messageId);
    }
}

// ------------------------------------------
// SEND PENDING SEEN RECEIPTS
// ------------------------------------------

function sendPendingSeenMessages() {

    if (!isInChat || !socket.connected) return;

    if (
        document.visibilityState !== "visible" ||
        !document.hasFocus()
    ) {
        return;
    }

    for (const messageId of pendingSeenMessages) {

        socket.emit("messageSeen", {
            messageId
        });
    }

    pendingSeenMessages.clear();
}

document.addEventListener(
    "visibilitychange",
    sendPendingSeenMessages
);

window.addEventListener(
    "focus",
    sendPendingSeenMessages
);

// ------------------------------------------
// MESSAGE SEEN RECEIPT
// ------------------------------------------

socket.on("messageSeen", (data) => {

    if (!data?.messageId) return;

    const message = messages.querySelector(
        `.message[data-message-id="${CSS.escape(data.messageId)}"]`
    );

    if (!message) return;

    const status = message.querySelector(".message-status");

    if (status) {
        status.textContent = "Seen";
    }
});

// ------------------------------------------
// TYPING FUNCTIONS
// ------------------------------------------

function stopTyping() {

    clearTimeout(typingStopTimeout);
    typingStopTimeout = null;

    if (!isTypingSent) return;

    isTypingSent = false;

    if (socket.connected) {
        socket.emit("typing", false);
    }
}


function startTyping() {

    if (!isInChat || !socket.connected) return;

    if (!isTypingSent) {

        isTypingSent = true;

        socket.emit("typing", true);
    }

    clearTimeout(typingStopTimeout);

    typingStopTimeout = setTimeout(() => {
        stopTyping();
    }, 200);
}


// Detect typing.
messageInput.addEventListener("input", () => {

    if (!messageInput.value.trim()) {
        stopTyping();
        return;
    }

    startTyping();
});

// Stop typing when the input loses focus.
messageInput.addEventListener("blur", stopTyping);

// ------------------------------------------
// PARTNER TYPING EVENT
// ------------------------------------------

socket.on("partnerTyping", (data) => {

    if (!isInChat) return;

    if (data?.isTyping) {

        const name = data.name || "Stranger";

        typingIndicator.textContent =
            `${name} is typing...`;

        typingIndicator.style.display = "block";

    } else {

        typingIndicator.style.display = "none";
    }

    ensureTypingIndicator();

    messages.scrollTop = messages.scrollHeight;
});

// ------------------------------------------
// AUTOMATIC SEARCH AFTER CHAT ENDS
// ------------------------------------------

function automaticallySearchAgain(reason = "next") {

    if (autoSearchPending) return;

    if (isSearching) return;

    resetChatFeatures();

    isInChat = false;
    isSearching = false;

    stopCountdown();

    currentSearchId = null;

    clearTimeout(autoSearchTimeout);

    autoSearchPending = true;

    messageInput.disabled = true;
    sendBtn.disabled = true;
    nextBtn.disabled = true;

    showSearchScreen();
    setSearchingUI();

    if (reason === "disconnect") {

        statusTitle.textContent =
            "Your partner disconnected";

        statusMessage.textContent =
            "Finding someone new for you...";

    } else {

        statusTitle.textContent =
            "Your partner left";

        statusMessage.textContent =
            "Finding someone new for you...";
    }

    autoSearchTimeout = setTimeout(() => {

        autoSearchPending = false;

        if (!socket.connected || !myProfile) return;

        if (isSearching || isInChat) return;

        beginSearch();

    }, 200);
}

// ------------------------------------------
// NEXT BUTTON
// ------------------------------------------

nextBtn.addEventListener("click", () => {

    if (!isInChat) return;

    nextBtn.disabled = true;

    socket.emit("leaveChat");

    automaticallySearchAgain("next");
});

// ------------------------------------------
// CHAT ENDED
// ------------------------------------------

socket.on("chatEnded", (data) => {

    if (suppressAutoSearch) {
        suppressAutoSearch = false;
        return;
    }

    automaticallySearchAgain(
        data?.reason === "disconnect" ? "disconnect" : "next"
    );
});

// ------------------------------------------
// PARTNER LEFT
// ------------------------------------------

socket.on("partnerLeft", (data) => {

    automaticallySearchAgain(
        data?.reason === "disconnect" ? "disconnect" : "next"
    );
});

// ------------------------------------------
// SERVER ERRORS
// ------------------------------------------

socket.on("appError", (message) => {

    if (typeof message !== "string") return;

    if (profileSubmissionPending) {

        profileError.textContent = message;

        profileSubmissionPending = false;
        profileSubmitBtn.disabled = false;

        return;
    }

    if (isSearching) {

        stopCountdown();

        isSearching = false;
        currentSearchId = null;

        setReadyUI();
    }

    statusTitle.textContent =
        "Something went wrong";

    statusMessage.textContent = message;
});

// ------------------------------------------
// SOCKET CONNECTION
// ------------------------------------------

socket.on("connect", () => {

    console.log("Connected to server:", socket.id);

    if (!myProfile) {

        showProfileScreen();

        return;
    }

    socket.emit("setProfile", {
        ...myProfile,
        browserId
    });
});

// ------------------------------------------
// PROFILE SAVED
// ------------------------------------------

socket.on("profileSaved", (profile) => {

    myProfile = {
        name: profile.name,
        gender: profile.gender
    };

    saveProfileLocally(myProfile);

    profileSubmitBtn.disabled = false;

    if (profileSubmissionPending) {

        profileSubmissionPending = false;

        isSearching = false;
        isInChat = false;
        currentSearchId = null;

        showSearchScreen();
        setReadyUI();

        return;
    }

    if (reconnecting) {

        reconnecting = false;

        resetChatFeatures();

        isSearching = false;
        isInChat = false;
        currentSearchId = null;

        stopCountdown();

        clearTimeout(autoSearchTimeout);
        autoSearchPending = false;

        showSearchScreen();
        setReadyUI();
    }
});

// ------------------------------------------
// SOCKET DISCONNECT
// ------------------------------------------

socket.on("disconnect", (reason) => {

    console.log(
        "Disconnected from server:",
        reason
    );

    resetChatFeatures();

    stopCountdown();

    clearTimeout(autoSearchTimeout);
    autoSearchPending = false;

    reconnecting = true;

    isSearching = false;
    isInChat = false;

    currentSearchId = null;

    if (myProfile) {

        showSearchScreen();

        statusTitle.textContent =
            "Connection lost";

        statusMessage.textContent =
            "Trying to reconnect to the server...";

        searchAnimation.classList.add("hidden");
        searchTimer.classList.add("hidden");

        connectBtn.classList.add("hidden");
        cancelBtn.classList.add("hidden");
    }
});

// ------------------------------------------
// CONNECTION ERROR
// ------------------------------------------

socket.on("connect_error", (error) => {

    console.error("Connection error:", error);

    if (!myProfile) return;

    statusTitle.textContent =
        "Unable to connect";

    statusMessage.textContent =
        "Check that the server is running and try again.";
});

// ------------------------------------------
// INITIALIZATION
// ------------------------------------------

function initializeApp() {

    try {

        const savedProfile =
            localStorage.getItem("randomChatProfile");

        if (savedProfile) {

            const profile = JSON.parse(savedProfile);

            if (
                profile &&
                isValidName(String(profile.name || "").trim()) &&
                validGender(profile.gender)
            ) {

                myProfile = {
                    name: String(profile.name).trim(),
                    gender: profile.gender
                };

                updateProfileDisplay();

                showSearchScreen();
                setReadyUI();

                return;
            }
        }

    } catch (error) {

        console.error(
            "Could not load saved profile:",
            error
        );
    }

    showProfileScreen();
}

initializeApp();
