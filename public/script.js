// Specify the base URL for the backend
const BASE_URL = 'https://part-out-project-chat-bot-1.onrender.com/'; // Change this when deploying to production


document.getElementById('agentTimestamp').textContent = new Date().toLocaleString('en-US');
const chatWindow = document.getElementById('chatWindow');
let currentUserId = null;

async function loadCurrentUser() {
    const response = await fetch('/chat-user');
    const data = await response.json();

    currentUserId = data.userId;

    socket.emit('setUserId', currentUserId);
}

loadCurrentUser();
async function loadChatHistory() {
    try {
        const response = await fetch(`${BASE_URL}/messages`);
        const messages = await response.json();

        messages.forEach(msg => {
            let sender;

            switch (msg.sender) {
                case 'user':
                    sender = 'User';
                    break;
                case 'openrouter':
                    sender = 'Agent';
                    break;
                case 'manager':
                    sender = 'Manager';
                    break;
                default:
                    sender = 'User';
            }

            appendMessage(sender, msg.message);
        });
    } catch (err) {
        console.error('Failed to load chat history:', err);
    }
}







// Setup WebSocket connection
const socket = io(BASE_URL);

// DOM elements

const chatInput = document.getElementById('chatInput');
const sendChatBtn = document.getElementById('sendChatBtn');
const go_to_main= document.getElementById('returnToProjectList');
loadChatHistory();
window.addEventListener('load', () => {
    chatInput.focus();
});
chatInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
        sendChatBtn.click();
    }
});
go_to_main.addEventListener('click', () => {
    window.location.href = '/';
});
// Send message to server
sendChatBtn.addEventListener('click', () => {
    const msg = chatInput.value.trim();
    if (!msg) return;

    appendMessage('User', msg);
    console.log(`User (${socket.id}) sent:`, msg);

    // Always disable input and button while waiting for Gemini's response
    chatInput.disabled = true;
    sendChatBtn.disabled = true;

    // Display a note to the user
    const note = document.createElement('div');
    note.id = 'openrouterNote';
    note.textContent = 'The assistant is generating a response.';
    note.style.color = 'blue';
    note.style.marginTop = '10px';
    chatWindow.appendChild(note);

    socket.emit('userMessage', msg);
    chatInput.value = '';
});

socket.off('agentReply'); // Ensure no duplicate listeners
// Receive reply from server/agent
socket.on('agentReply', (reply) => {
    appendMessage('Agent', reply);

    // Re-enable input and button after receiving Gemini's response
    chatInput.disabled = false;
    sendChatBtn.disabled = false;

    // Remove the note if it exists
    const note = document.getElementById('openrouterNote');
    if (note) {
        chatWindow.removeChild(note);
    }
});

// Remove redundant listener for `userIncomingMessage`
socket.off('userIncomingMessage');

// Listen for manager replies
socket.on('managerReply', (reply) => {
    appendMessage('Manager', reply);
});

// Helper to format timestamp
function formatTimestamp() {
    const now = new Date();
    const date = now.toLocaleDateString('en-US');
    const time = now.toLocaleTimeString('en-US');
    return `${date}, ${time}`;
}

// Helper to show messages with proper format
function appendMessage(sender, message) {
    const messageDiv = document.createElement('div');

    // Determine the class based on the sender
    if (sender === 'Agent') {
        messageDiv.className = 'message agent-message';
    } else if (sender === 'Manager') {
        messageDiv.className = 'message manager-message';
    } else {
        messageDiv.className = 'message user-message';
    }

    const timestamp = formatTimestamp();
    const timestampElement = document.createElement('small');
    timestampElement.className = 'timestamp';
    timestampElement.textContent = timestamp;

    const messageContent = document.createElement('p');

    // Determine the label based on the sender
    if (sender === 'Agent') {
        messageContent.textContent = `👷 Agent (OpenRouter): ${message}`;
    } else {
        messageContent.textContent = `🧑 You: ${message}`;
    }

    messageDiv.appendChild(timestampElement);
    messageDiv.appendChild(messageContent);

    chatWindow.appendChild(messageDiv);
    chatWindow.scrollTop = chatWindow.scrollHeight;
}

// Update agent timestamp dynamically
const agentTimestampElement = document.getElementById('agentTimestamp');
if (agentTimestampElement) {
    agentTimestampElement.textContent = formatTimestamp();
}
