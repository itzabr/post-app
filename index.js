require("dotenv").config();
require("./config/passport");
const express=require('express');
const app=express();
const userModel=require('./models/user');
const postModel=require('./models/post')
const cookieParser = require('cookie-parser');
const bcrypt = require('bcrypt');
const jwt=require('jsonwebtoken');
const crypto=require('crypto');
const mongoose = require('mongoose');
const Notification = require("./models/notification");
const Message = require("./models/message");
mongoose.connect(process.env.DB_URL);
app.set('view engine','ejs');
app.use(express.json());
app.use(express.urlencoded({extended:true}));
app.use(cookieParser());
const path = require('path');
const upload = require('./config/multer.config');
app.use(express.static(path.join(__dirname,"public")));
const nodemailer = require("nodemailer");

//Socket.io
const http = require("http");
const { Server } = require("socket.io");
const server = http.createServer(app);
const io = new Server(server);

const session = require("express-session");
const passport = require("passport");

app.use(session({
  secret: "keyboard cat",
  resave: false,
  saveUninitialized: false
}));

app.use(passport.initialize());
app.use(passport.session());



app.get('/',(req,res)=>{
    res.render('index');
});

app.post('/register',async (req,res)=>{
    let {email,password,username,name,age}=req.body;

    const ttoken = crypto.randomBytes(32).toString("hex");

    let user=await userModel.findOne({email:email});
    if(user){
        res.send("User already registered. Please Login");
    }

    const hashed_password=await bcrypt.hash(password,10);

    const userCreated = await userModel.create({
        name,
        password: hashed_password,
        username,
        email,
        age,
        verifyToken: ttoken,
        isVerified: false
        });

    
    let token=jwt.sign({email:email, userid:userCreated._id},process.env.JWT_SECRET);
    res.cookie("tokenwa",token);
    const verifyLink = `${process.env.BASE_URL}/verify/${ttoken}`;
    
    const sendMail = require("./utils/sendMail");
    console.log("SENDING MAIL TO:", email);

    await sendMail(email, verifyLink);

    res.render("check-email");

})

app.get('/login',(req,res)=>{
    res.render("login");
})

app.post('/login',async (req,res)=>{
    let {email,password}=req.body;

    let user=await userModel.findOne({email:email});
    if(!user){
        res.send("Email or Password is incorrect!");
    }
    if (!user.isVerified) {
        return res.send("Please verify your email before logging in.");
    }

    bcrypt.compare(password,user.password,(err,result)=>{
        if(result){
            let token=jwt.sign({email:email, userid:user._id},process.env.JWT_SECRET);
            res.cookie("tokenwa",token);
            res.status(200).redirect("/feed");
        }
        else{
            res.send("Email or Password is Incorrect");
        }
    })
    
})

app.get('/logout',(req,res)=>{
    res.cookie("tokenwa","");
    res.redirect('/login');
})

app.get('/profile',isLoggedIn,async (req,res)=>{
    let user=await userModel.findOne({email:req.user.email}).populate("posts");
    res.render("profile",{user});
})

// Profile option page rendering 
app.get("/profile/upload",(req,res)=>{
    res.render("profileupload")
})

// Profile pic upload backend logic
app.post("/upload",isLoggedIn,upload.single("image"),async (req,res)=>{
    let user = await userModel.findOne({email:req.user.email});
    user.profilepic=req.file.filename;
    await user.save();
    res.redirect("/profile");
})

// Profile me like kar rhe ho 
app.get('/like/:id',isLoggedIn,async (req,res)=>{
    let post=await postModel.findOne({_id:req.params.id}).populate("user");
    const Notification = require("./models/notification");

        if (post.user.toString() !== req.user.userid) {
        await Notification.create({
            user: post.user,
            from: req.user.userid,
            type: "like",
            post: post._id,
            message: "liked your post:"
            });

    }

    if(post.likes.indexOf(req.user.userid)===-1){
        // Agr is user ka post ke liked array me id nhi hai to like kar do i mean post ke like array me push kr do iska id 
        post.likes.push(req.user.userid);
    }
    else{
        post.likes.splice(post.likes.indexOf(req.user.userid),1);
    }
    await post.save();
    res.redirect("/profile");
})

// Feed me kisika post like kar rhe ho 
app.get('/flike/:id', isLoggedIn, async (req, res) => {
  let post = await postModel.findById(req.params.id);

  const Notification = require("./models/notification");

  const alreadyLiked = post.likes.includes(req.user.userid);

  if (!alreadyLiked) {
    post.likes.push(req.user.userid);

    // 🔔 CREATE NOTIFICATION (only if not liking own post)
    if (post.user.toString() !== req.user.userid) {
      await Notification.create({
        user: post.user,            // who receives
        from: req.user.userid,      // who liked
        type: "like",
        post: post._id,
        message: "liked your post"
      });
    }

  } else {
    post.likes.pull(req.user.userid);
  }

  await post.save();
  res.redirect(req.get("Referrer") || "/feed");
});


app.post('/post',isLoggedIn,async (req,res)=>{
    let user=await userModel.findOne({email:req.user.email});
    let {content} = req.body;
    let post = await postModel.create({
        user:user._id,
        content:content
    });
    user.posts.push(post._id);
    await user.save();
    res.redirect(req.get("Referrer") || "/feed");

})

app.get("/edit/:id",isLoggedIn,async (req,res)=>{
    let post = await postModel.findOne({_id:req.params.id})

    if (post.user.toString() !== req.user.userid) {
    return res.send("Not authorized");
  }
    res.render("edit",{post});
})

app.post("/edit/:id",isLoggedIn,async (req,res)=>{
    let post = await postModel.findById(req.params.id);

  if (post.user.toString() !== req.user.userid) {
    return res.send("Not authorized");
  }

  post.content = req.body.content;
  await post.save();

  res.redirect("/profile");
})

app.get("/feed", isLoggedIn, async (req, res) => {
  const user = await userModel.findOne({ email: req.user.email });

  const unreadCount = await Notification.countDocuments({
    user: req.user.userid,
    isRead: false
  });

  const posts = await postModel
    .find()
    .populate("user")
    .populate("comments.user")
    .sort({ date: -1 });

  res.render("feed", { posts, currentUser: user, user, unreadCount });
});

app.get("/delete/:id", isLoggedIn, async (req, res) => {
  let post = await postModel.findById(req.params.id);

  if (!post) {
    return res.redirect("/profile");
  }

  // 🔒 Only owner can delete
  if (post.user.toString() !== req.user.userid) {
    return res.redirect("/profile?error=notauthorized");
  }

  // remove post
  await postModel.findByIdAndDelete(req.params.id);

  // also remove post id from user's posts array
  await userModel.findByIdAndUpdate(post.user, {
    $pull: { posts: req.params.id }
  });

  res.redirect("/profile");
});

app.post("/comment/:id", isLoggedIn, async (req, res) => {

  const post = await postModel
    .findById(req.params.id)
    .populate("user");   // we need post owner

  if (!post) {
    return res.send("Post not found");
  }

  // 1️⃣ Add comment
  post.comments.push({
    user: req.user.userid,
    text: req.body.text
  });

  await post.save();

  // 2️⃣ Create notification (only if not commenting on own post)
  if (post.user._id.toString() !== req.user.userid) {

    await Notification.create({
      user: post.user._id,       // receiver (post owner)
      from: req.user.userid,     // actor (commenter)
      type: "comment",
      post: post._id,
      message: "commented on your post:"
    });
  }

  // 3️⃣ Go back to where user was
  res.redirect(req.get("Referrer") || "/feed");
});


app.get("/user/:id", isLoggedIn, async (req, res) => {
  const profileUser = await userModel
    .findById(req.params.id)
    .populate({
      path: "posts",
      populate: [
        { path: "user" },          // who posted
        { path: "comments.user" } // who commented
      ]
    });

  if (!profileUser) {
    return res.redirect("/feed");
  }

  res.render("userprofile", {
    profileUser,
    currentUser: req.user
  });
});

app.get("/search/users", isLoggedIn, async (req, res) => {
  const query = req.query.q;

  if (!query) return res.json([]);

  const users = await userModel.find({
    username: { $regex: "^" + query, $options: "i" }   // starts with
  }).select("username profilepic");

  res.json(users);
});


app.get("/verify/:token", async (req, res) => {
  const user = await userModel.findOne({ verifyToken: req.params.token });

  if (!user) {
    return res.send("Invalid or expired link");
  }

  user.isVerified = true;
  user.verifyToken = null;
  await user.save();

  res.render("verified");

});

// Start Google login
app.get("/auth/google",
  passport.authenticate("google", { scope: ["profile", "email"] })
);

// Google callback
app.get("/auth/google/callback",
  passport.authenticate("google", { failureRedirect: "/login" }),
  (req, res) => {

    // Create JWT token for this user
    const token = jwt.sign(// Here req.user is coming from Passport+google respones so it can find the user details 
      { email: req.user.email, userid: req.user._id },
      process.env.JWT_SECRET
    );

    // Store token in cookie (same system as normal login)
    res.cookie("tokenwa", token, {
      httpOnly: true
    });

    // Now user is logged in in YOUR system
    res.redirect("/feed");
  }
);

 // Following and Unfollowing part 
app.get("/follow/:id", isLoggedIn, async (req, res) => {

  const targetUser = await userModel.findById(req.params.id); // user to follow
  const currentUser = await userModel.findById(req.user.userid); // me

  if (!targetUser || !currentUser) {
    return res.send("User not found");
  }

  const alreadyFollowing = targetUser.followers.includes(currentUser._id);

  if (!alreadyFollowing) {
    // FOLLOW
    targetUser.followers.push(currentUser._id);
    currentUser.following.push(targetUser._id);

    // 🔔 CREATE FOLLOW NOTIFICATION
    await Notification.create({
      user: targetUser._id,      // receiver
      from: currentUser._id,     // actor
      type: "follow",
      message: "started following you"
    });

  } else {
    // UNFOLLOW
    targetUser.followers.pull(currentUser._id);
    currentUser.following.pull(targetUser._id);
  }

  await targetUser.save();
  await currentUser.save();

  res.redirect(req.get("Referrer") || "/feed");
});



// Show who liked the post 
app.get("/post/:id/likes", isLoggedIn, async (req, res) => {
  const post = await postModel
    .findById(req.params.id)
    .populate("likes", "username profilepic");

  if (!post) return res.json([]);

  res.json(post.likes);
});


// Show the notification
app.get("/notifications", isLoggedIn, async (req, res) => {

    await Notification.updateMany(
    { user: req.user.userid, isRead: false },
    { $set: { isRead: true } }
  );
  const notifications = await Notification
    .find({ user: req.user.userid })
    .populate("from")
    .populate("post")
    .sort({ createdAt: -1 });

  res.render("notifications", { notifications });
});

// Show the post , for which the notifaction comes 
app.get("/post/:id", isLoggedIn, async (req, res) => {
  const post = await postModel
    .findById(req.params.id)
    .populate("user")
    .populate("comments.user");

  if (!post) {
    return res.send("Post not found");
  }

  res.render("singlePost", { post, currentUser: req.user });
});

//Route to open a chat 
app.get("/chat/:id", isLoggedIn, async (req, res) => {

  const otherUserId = req.params.id;      // person I want to chat with
  const myId = req.user.userid;           // logged-in user

  // Fetch all messages between these two users
  const messages = await Message.find({
    $or: [
      { from: myId, to: otherUserId },
      { from: otherUserId, to: myId }
    ]
  }).sort({ createdAt: 1 });

  const otherUser = await userModel.findById(otherUserId);

  res.render("chat", {
    messages,
    otherUser,
    currentUser: myId
  });
});

// Route to send a message
app.post("/chat/:id", isLoggedIn, async (req, res) => {

  const otherUserId = req.params.id;

  await Message.create({
    from: req.user.userid,
    to: otherUserId,
    text: req.body.text
  });

    sender = req.user.userid
    receiver = req.params.id
  await Notification.create({
    user: receiver,        // who will receive notification
    from: sender,          // who sent the message
    type: "message",
    text: "sent you a message"
    });

  res.redirect("/chat/" + otherUserId);
});

// Route to open the chat section of the logged in user
app.get("/chats", isLoggedIn, async (req, res) => {
  const myId = req.user.userid;

  // find all messages where I am sender OR receiver
  const messages = await Message.find({
    $or: [
      { from: myId },
      { to: myId }
    ]
  }).populate("from to");

  // collect unique users
  const usersMap = {};

  messages.forEach(m => {
    if (m.from._id.toString() !== myId) {
      usersMap[m.from._id] = m.from;
    }
    if (m.to._id.toString() !== myId) {
      usersMap[m.to._id] = m.to;
    }
  });

  const chatUsers = Object.values(usersMap);

  res.render("chats", { chatUsers });
});

function isLoggedIn(req,res,next){
    if(!req.cookies.tokenwa){
        return res.redirect("/login");
    }else{
        let data=jwt.verify(req.cookies.tokenwa,process.env.JWT_SECRET);
        req.user=data;
    }
    next();
}


// Socket server logic / code : 
const onlineUsers = {}; // userId -> socketId
io.on("connection", socket => {
  console.log("🔌 Socket connected:", socket.id);

  // when user opens site and connects socket
  socket.on("join", userId => {
    onlineUsers[userId] = socket.id;
    console.log("User online:", userId);
  });

  socket.on("disconnect", () => {
    for (let id in onlineUsers) {
      if (onlineUsers[id] === socket.id) {
        delete onlineUsers[id];
      }
    }
    console.log("❌ Socket disconnected:", socket.id);
  });

  // real-time message handler
  socket.on("sendMessage", async data => {
    const { from, to, text } = data;

    // 1️⃣ save message in DB
    const msg = await Message.create({ from, to, text });

    // 2️⃣ send to receiver if online
    const receiverSocket = onlineUsers[to];
    if (receiverSocket) {
      io.to(receiverSocket).emit("newMessage", msg);
    }

    // 3️⃣ send back to sender
    socket.emit("newMessage", msg);

    // 4️⃣ create notification
    if (from !== to) {
      await Notification.create({
        user: to,
        from,
        type: "message",
        message: "sent you a message"
      });
    }
  });
});


server.listen(process.env.PORT || 3000);
