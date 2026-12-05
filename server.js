require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const path = require('path');
const configureAuth = require('./config/auth');
const { verifyCsrf } = require('./middleware/verifyCsrf');
const User = require('./models/User');

const Project = require('./models/Project');
const PartLot = require('./models/PartLot');
const Metadata = require('./models/Metadata');//for brickset and rebrickable metadata caching
const Message = require('./models/Message'); // Import the Message model for the chatbot
const updatePartQuantity = require('./routes/updatePartQuantity');
const deleteProject = require('./routes/deleteProject');
const adminRouter = require('./routes/admin');
const importProject = require('./services/importProject');

// Middleware Functions
const verifyProjectAccess = require('./middleware/verifyProjectAccess');
const verifyRoles = require('./middleware/verifyRoles');
const verifySession = require('./middleware/verifySession');

const app = express();
const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/partOutDB';

const http = require('http');
const { Server } = require('socket.io');
const server = http.createServer(app);
const io = new Server(server);
app.set('io', io);

// Middleware
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
configureAuth(app);
app.use('/admin', adminRouter);

// Verify token and that requesting party is an admin or user
io.engine.use(app.locals.sessionMiddleware);
app.use('/projects', verifySession); 
app.use('/projects', verifyRoles('admin', 'user'));
app.use('/projects', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use('/projects', verifyCsrf);

// Owners can edit; admins can also view and delete other users' projects.
app.use('/projects/:projectId', verifyProjectAccess);

// Helper to fetch all parts for a set from Rebrickable (handling pagination)
async function fetchRebrickableSetParts(setNumber) {
 
  const rebrickableKey = process.env.REBRICKABLE_API_KEY;
   
    // First, check if the set is already cached in MongoDB
    const cachedSet = await Metadata.findOne({
      setID: setNumber
    });

    if (cachedSet&& cachedSet.setParts && cachedSet.setParts.length > 0 ) {
      console.log('Set data loaded from database:', setNumber);
      return cachedSet.setParts;
    }
  if (!rebrickableKey) {
    const error = new Error('REBRICKABLE_API_KEY is not defined in environment variables.');
    error.status = 500;
    throw error;
  }
  console.log('Fetching parts for set number:', setNumber);
  // setParts will incrementally gain part data from each paged response
  const setParts = [];

  let nextUrl = `https://rebrickable.com/api/v3/lego/sets/${setNumber}/parts/?page_size=1000`;

  // Loop through all discoverable page URLs
  while (nextUrl) {
    const response = await fetch(nextUrl, {
      headers: {
        'Authorization': `key ${rebrickableKey}`,
        'Accept': 'application/json'
      }
    });

    // Handle errors from Rebrickable
    if (!response.ok) {
      if (response.status === 404) {
        const error = new Error(`Set "${setNumber}" was not found on Rebrickable.`);
        error.status = 404;
        throw error;
      }
      const errorText = await response.text();
      const error = new Error(`Rebrickable API error (${response.status}): ${errorText}`);
      error.status = response.status;
      throw error;
    }

    const data = await response.json();
   

    // Handle no data found
    if (data.results.length === 0 && !data.previous) {
      const error = new Error(`No data found for set "${setNumber}" on Rebrickable.`);
      error.status = 404;
      throw error;
    }

    if (Array.isArray(data.results)) {
      // Exclude entries where is_spare is true
      const filteredResults = data.results.filter(part => !part.is_spare);
      setParts.push(...filteredResults);
    }

    // API endpoint for next page of parts
    nextUrl = data.next;
  }
  // Cache the set parts in the database
  await Metadata.findOneAndUpdate(
      { number: setNumber },
      {
          $set: {
              setParts: setParts,
              cachedAt: new Date()
          },
          $setOnInsert: {
              setID: setNumber,
          }
      },
      {
          upsert: true,
          returnDocument: 'after',
          runidators: true
      }
  );
  return setParts;
}

// POST Project with PartLots
// Fetches a set's part inventory from Rebrickable and initializes a new project with the inventory
app.post('/projects', async (req, res) => {
  try {
    const setNumber = (req.body.setNumber || '').trim();
    if (!setNumber) {
      return res.status(400).json({ error: 'Set number is required.' });
    }

    // Fetch all parts for the set from Rebrickable
    const setParts = await fetchRebrickableSetParts(setNumber);

    const projectData = {
      userId: req.userId,
      setId: setNumber
    };

    const projectName = (req.body.projectName || '').trim();
    if (projectName) {
      projectData.projectName = projectName;
    }

    const savedProject = await importProject(projectData, setParts);

    return res.status(201).json({
      message: 'Project created successfully.',
      project: savedProject,
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error('Error creating project:', error);
    return res.status(500).json({
      error: 'Internal server error: ' + error.message
    });
  }
});

// GET Projects
// Retrieves Projects associated with current user
app.get('/projects', async (req, res) => {
  try {
    const projects = await Project.find({ userId: req.userId });
    return res.status(200).json({ projects });
  } catch (error) {
    console.error('Error fetching projects:', error);
    return res.status(500).json({
      error: 'Internal server error: ' + error.message
    });
  }
});

// GET PartLots
// Retrieves PartLots for a specific project if the current user owns that project
app.get('/projects/:projectId/part-lots', async (req, res) => {
  try {
    const { projectId } = req.params;

    if (!mongoose.Types.ObjectId.isid(projectId)) {
      return res.status(400).json({ error: 'Inid project ID format.' });
    }

    // Get user's project part list as JS Objects
    const partLots = await PartLot.find({ projectId: req.project._id }).lean();

    // Get Rebrickable's part data for the user's project set
    const setParts = await fetchRebrickableSetParts(req.project.setId);

    // Look up images by part and color
    const partColorImgMap = new Map();
    for (const item of setParts) {
      partColorImgMap.set(`${item.part.part_num}:${item.color.id}`, item.part.part_img_url || null);
    }

    for (const lot of partLots) {
      lot.part_img_url = partColorImgMap.get(`${lot.partId}:${lot.colorId}`) || null;
    }

    return res.status(200).json({
      partLots,
      canEdit: req.project.userId.toString() === req.userId.toString(),
      project: { projectName: req.project.projectName, setId: req.project.setId }
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error('Error fetching part lots:', error);
    return res.status(500).json({
      error: 'Internal server error: ' + error.message
    });
  }
});

// Save a part quantity after the existing auth, CSRF and project ownership checks.
app.put('/projects/:projectId/part-lots/:partLotId', updatePartQuantity);


// PUT Project name
// Renames Project with the request projectName
app.put('/projects/:projectId', async (req, res) => {
  try {
    const { projectId } = req.params;

    if (!req.body) {
      return res.status(400).json({ message: 'Missing request body.' });
    }
    const { projectName } = req.body;

    const updatedProject = await Project.findByIdAndUpdate(
      projectId,
      { projectName: projectName },
      { returnDocument: 'after', runidators: true }
    );

    if (!updatedProject) {
      return res.status(404).json({ message: 'Project not found.' });
    }

    return res.status(200).json({
      message: 'Project updated successfully.',
      updatedProject
    });
  } catch (error) {
    console.error('Error renaming project:', error);
    return res.status(500).json({
      error: 'Internal server error: ' + error.message
    });
  }
});

// DELETE Project
app.delete('/projects/:projectId', deleteProject);

// GET Set Details
app.get('/sets/:setNumber', async (req, res) => {
 const { setNumber } = req.params;

  try {
    // First, check if the set is already cached in MongoDB
    const cachedSet = await Metadata.findOne({
      setID: setNumber
    });

    if (cachedSet && cachedSet.setdata) {
      console.log('Set data loaded from database:', setNumber);
      return res.status(200).json(cachedSet.setdata);
    }
    const requestBody = new URLSearchParams();
    requestBody.append('apiKey', process.env.BRICKSET_API_KEY);
    requestBody.append('userHash', ''); // Empty since no  Brickset account involved
    requestBody.append('params', JSON.stringify({ setNumber: `${setNumber}` }));

    const response = await fetch('https://brickset.com/api/v3.asmx/getSets', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: requestBody
    });

    // Handle errors from Brickset
    if (!response.ok) {
      const errorText = await response.text();
      return res.status(response.status).json(`Brickset API error (${response.status}): ${errorText}`);
    }

    const data = await response.json();
    console.log('Set data loaded:', data);
    // Handle no data found
    if (data.matches === 0) {
      return res.status(404).json(`No data found for set "${setNumber}" on Brickset.`)
    }
    const set = data.sets[0];
    
    // Cache the set metadata in the database
    await Metadata.findOneAndUpdate(
    { setID: setNumber },
    {
        $set: {
        number: setNumber,
        numberVariant: set.numberVariant,
        name: set.name,
        setdata: set,
        cachedAt: new Date()
        },
        $setOnInsert: {
            setID: setNumber
        }
    },
    {
        upsert: true,
        returnDocument: 'after',
        runidators: true
    }
    );
    return res.status(200).json(set);

  } catch (error) {
    console.error('Error fetching set details:', error);
    return res.status(500).json({
      error: 'Internal server error: ' + error.message
    });
  }
});

// GET Set instructions
app.get('/sets/instructions/:setNumber', async (req, res) => {
  const { setNumber } = req.params;
  
  try {
    const requestBody = new URLSearchParams();
    requestBody.append('apiKey', process.env.BRICKSET_API_KEY);
    requestBody.append('setNumber', setNumber);

    const response = await fetch('https://brickset.com/api/v3.asmx/getInstructions2', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: requestBody
    });

    // Handle errors from Brickset
    if (!response.ok) {
      const errorText = await response.text();
      return res.status(response.status).json(`Brickset API error (${response.status}): ${errorText}`);
    }

    const data = await response.json();

    // Handle no data found
    if (data.matches === 0) {
      return res.status(404).json(`No data found for set "${setNumber}" on Brickset.`)
    }

    return res.status(200).json(data.instructions);

  } catch (error) {
    console.error('Error fetching set instructions:', error);
    return res.status(500).json({
      error: 'Internal server error: ' + error.message
    });
  }
});

// Return JSON for unexpected middleware/session errors without exposing details.
app.use((error, req, res, next) => {
  const status = error.status === 400 ? 400 : 500;
  res.status(status).json({ error: status === 400 ? 'Inid request.' : 'Internal server error.' });
});

// Associate client with channel corresponding to currently-open project
io.on('connection', (socket) => {
  // Check if client has access to requested project
  const projectId = socket.handshake.auth.project;
  // No project is currently open; no project room is needed
  if (!projectId) {
    return;
  }
  try {
    (async () => {
      const requestedProject = await Project.findById(projectId);
       let userId = socket.request.session?.passport?.user?.id;
      
      const role = socket.request.session?.passport?.user?.role;
      console.log('Socket connection for project:', projectId, 'by user:', userId, 'with role:', role);
      if (requestedProject.userId.toString() === userId || role === 'admin') {
        socket.join(projectId);
      }
    })();
  } catch (error) {
    console.error('Error authenticating socket connection:', error);
    return;
  }
});

// Connect to MongoDB and create the Google account uniqueness index before login.
mongoose.connect(MONGODB_URI)
  .then(() => User.init())
  .then(() => {
    console.log('Connected to MongoDB.');
    server.listen(PORT, () => {
      console.log(`Server listening on http://localhost:${PORT}`);
    });
  })
  .catch(err => {
    console.error('MongoDB connection error:', err);
  });
//---------------------------Chat Bot---------------------------
io.on('connection', (socket) => {
    console.log('CONNECTED', socket.id);
  
});
  const openRouterModel = process.env.OPENROUTER_MODEL || 'openrouter/free';
  // WebSocket: handle client connections
  io.on('connection', (socket) => {
    console.log('A user connected:', socket.id);
    //temporary because google auth is incompatabole with this version
    userId = '6ac9ce390ab3d9be664c012f';
      
    socket.on('setUserId', (userId) => {
        socket.userId = userId;
      
        console.log('User associated with socket:', userId);
    });
    // When a user sends a message...
    socket.on('userMessage', async (msg) => {
        console.log(`User (${socket.id}) says:`, msg);

        // Broadcast the user message to all clients, including the manager
        socket.broadcast.emit('userIncomingMessage', msg);
        if (!msg) return;
        //temp guest ID to be replaced with actual user ID in production
        const userId = socket.userId;
        try {
            const savedMessage =  await Message.create({ sender: 'user',userId: userId, message: msg });
        } catch (err) {
            console.error('Failed to save message:', err);
        }
            const controller = new AbortController();

            const timeout = setTimeout(() => {
                controller.abort();
            }, 30000); // 30 seconds
            // Prepare OpenRouter request
            try {
                //verify that the key to open router is in the .env file
                if (!process.env.OPENROUTER_API_KEY) {
                    throw new Error('Missing OPENROUTER_API_KEY in .env');
                }
                //temporary becasue google auth is incompatable with this version
                userId = '6ac9ce390ab3d9be664c012f';
                  
                //find all projects for that user
                const projects = await Project.find({userId: userId});
                console.log('Projects found:', projects.length);
                //get message history
                const history = await Message.find({
                    userId: userId
                })
                .sort({ createdAt: -1 })
                .limit(10)
                .lean();
                history.reverse();

                console.log('History messages found:', history.length);
                //generate the context for openrouter to pull what sets and parts they don't have
                const conversationHistory = history
                .map(message => `${message.sender}: ${message.message}`)
                .join('\n');

                const projectContext = (await Promise.all(
                    projects.map(async project => {
                const metadata = (await Metadata.findOne({ setID: project.setId }))
                const setdata = metadata.setdata
                let theme
                let subtheme
                if (setdata!=null)
                {
                  console.log(setdata)
                  theme = setdata.theme
                  subtheme = setdata.subtheme
                }
                const partLots = await PartLot.find({
                    projectId: project._id
                });

                const missingParts = partLots
                    .filter(p => p.projectQuantity < p.targetQuantity)
                    .sort((a, b) =>
                        (b.targetQuantity - b.projectQuantity) -
                        (a.targetQuantity - a.projectQuantity)
                    )
                    .slice(0, 10);

                    return `
                Project Name: ${project.projectName}
                Set ID: ${project.setId}
                Set Theme:${theme}
                Set Subtheme:${subtheme}
                Missing Parts:
                ${missingParts.map(part => `
                Part Name: ${part.partName}
                Part ID: ${part.partId}
                Need: ${part.targetQuantity - part.projectQuantity}
                `).join('\n')}
                `;
                    })
                )).join('\n\n');
                
                const legoContext = `
                Message History:
                ${conversationHistory}

                Projects:
                ${projectContext}
                `;

                console.log(legoContext);
                const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
                    method: 'POST',
                    headers: {
                        'Authorization': 'Bearer ' + process.env.OPENROUTER_API_KEY,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        model: openRouterModel,
                        messages: [
                            {
                                role: 'system',
                                content: `You are a LEGO inventory assistant.
                                Use only the project and part information provided below.
                                Rules:
                                - Do not invent projects, sets, part counts, or set IDs.
                                - If information is not present, say you do not know.
                                - Answer in plain text.
                                - Do not use markdown tables.
                                - Keep responses under 200 words unless the user requests more detail.
                                - Answer the user's question directly before providing additional information.
                                - Do not act like a salesperson.
                                - Do not use emojis.
                                - When discussing project completion, use only the supplied project data.
                                User inventory data:
                                ${legoContext}`
                            },
                            {
                                role: 'user',
                                content: msg
                            }
                        ],
                    }),
                    signal: controller.signal
                });
                clearTimeout(timeout);
                // End of timeout handling

                const result = await response.json();
                console.log(JSON.stringify(result, null, 2));
                if (!response.ok) {
                    throw new Error(result.error?.message || `OpenRouter returned HTTP ${response.status}`);
                }
                const reply = result.choices?.[0]?.message?.content || 'I could not generate a response.';
                if (!msg || !userId) return;
                try {
                    const savedMessage =  await Message.create({ sender: 'openrouter',userId: userId, message: reply });

                } catch (err) {
                    clearTimeout(timeout);
                    console.error('Failed to save message:', err);
                }
                console.log(reply);
                socket.emit('agentReply', reply); // Broadcast the model reply to all clients
            } catch (error) {
                clearTimeout(timeout);
                console.error('Error with OpenRouter:', error);
                socket.emit('agentReply', 'Sorry, there was an error processing your request.');
            }
        
    });
  });
  app.get('/chat-user', verifySession, (req, res) => {
    res.json({
        userId: req.userId
    });
});
    app.get('/messages', verifySession, async (req, res) => {
    try {
      //temporary becasue google auth is incompatable with this version
                userId = '6ac9ce390ab3d9be664c012f';
        const messages = await Message.find({ userId: req.userId }).sort({ createdAt: 1 });
        res.json(messages);
    } catch (err) {
        console.error('Failed to fetch messages:', err);
        res.status(500).json({ error: 'Failed to fetch messages' });
    }
});
