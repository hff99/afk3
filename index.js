
require("dotenv").config();

const {
  Client,
  GatewayIntentBits,
  Partials,
  EmbedBuilder
} = require("discord.js");

const { Player } = require("discord-player");
const { YoutubeExtractor } = require("discord-player-youtubei");

const fs = require("node:fs");
const path = require("node:path");

const TOKEN = process.env.DISCORD_TOKEN;
const STATE_FILE = path.join(__dirname, "voice-state.json");

if (!TOKEN) {
  console.error("Missing DISCORD_TOKEN.");
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Channel]
});

const player = new Player(client);
const savedVoiceChannels = new Map();

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const data = JSON.parse(
        fs.readFileSync(STATE_FILE, "utf8")
      );

      for (const [guildId, channelId] of Object.entries(data)) {
        savedVoiceChannels.set(guildId, channelId);
      }
    }
  } catch (error) {
    console.error("State loading error:", error);
  }
}

function saveState() {
  try {
    fs.writeFileSync(
      STATE_FILE,
      JSON.stringify(Object.fromEntries(savedVoiceChannels), null, 2)
    );
  } catch (error) {
    console.error("State saving error:", error);
  }
}

function replyEmbed(title, description, color = 0x2563eb) {
  return new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription(description)
    .setTimestamp();
}

function getVoiceChannel(message) {
  return message.member?.voice?.channel ?? null;
}

async function ensurePlayerInChannel(message, voiceChannel) {
  const existingQueue = player.nodes.get(message.guild.id);

  if (existingQueue) {
    const currentChannelId = existingQueue.channel?.id;

    if (currentChannelId && currentChannelId !== voiceChannel.id) {
      await message.reply({
        embeds: [
          replyEmbed(
            "تنبيه",
            "أنا موجود في روم صوتي آخر. ادخل نفس الروم أولًا.",
            0xf59e0b
          )
        ]
      });

      return null;
    }

    return existingQueue;
  }

  savedVoiceChannels.set(message.guild.id, voiceChannel.id);
  saveState();

  return true;
}

player.events.on("playerStart", (queue, track) => {
  const textChannel = queue.metadata?.channel;

  if (textChannel) {
    textChannel.send({
      embeds: [
        replyEmbed(
          "🎶 شغّال الآن",
          `**${track.title}**\nالمدة: \`${track.duration}\``
        )
      ]
    }).catch(() => {});
  }
});

player.events.on("error", (queue, error) => {
  console.error("Player error:", error);
});

player.events.on("playerError", (queue, error) => {
  console.error("Track playback error:", error);

  const textChannel = queue?.metadata?.channel;

  if (textChannel) {
    textChannel.send(
      "تعذّر استخراج الصوت من هذا المقطع. جرّب أغنية أخرى."
    ).catch(() => {});
  }
});

client.once("ready", async () => {
  console.log(`Logged in as ${client.user.tag}`);

  try {
    await player.extractors.register(YoutubeExtractor, {});
    console.log("YouTube extractor loaded successfully.");
  } catch (error) {
    console.error("YouTube extractor registration failed:", error);
    return;
  }

  for (const [guildId, channelId] of savedVoiceChannels) {
    try {
      const guild = await client.guilds.fetch(guildId);
      const channel = await guild.channels.fetch(channelId);

      if (channel && channel.isVoiceBased()) {
        const queue = player.nodes.create(guild, {
          metadata: { channel: null },
          selfDeaf: false,
          leaveOnEmpty: false,
          leaveOnEnd: false,
          leaveOnStop: false
        });

        await queue.connect(channel);

        console.log(
          `Rejoined voice channel ${channelId} in ${guildId}`
        );
      }
    } catch (error) {
      console.error(`Could not rejoin ${guildId}:`, error);
    }
  }
});

client.on("messageCreate", async (message) => {
  if (message.author.bot || !message.guild) return;

  const content = message.content.trim();
  const command = content[0];
  const query = content.slice(1).trim();

  if (!["ش", "ط", "س"].includes(command)) return;

  const queue = player.nodes.get(message.guild.id);

  // ش = تشغيل
  if (command === "ش") {
    if (!query) {
      return message.reply(
        "اكتب اسم الأغنية بعد حرف ش.\nمثال: `ش راشد الماجد المسافر`"
      );
    }

    const voiceChannel = getVoiceChannel(message);

    if (!voiceChannel) {
      return message.reply(
        "ادخل روم صوتي أول، ثم اكتب أمر التشغيل."
      );
    }

    try {
      const existing = await ensurePlayerInChannel(
        message,
        voiceChannel
      );

      if (!existing) return;

      const result = await player.play(voiceChannel, query, {
        nodeOptions: {
          metadata: { channel: message.channel },
          selfDeaf: false,
          leaveOnEmpty: false,
          leaveOnEnd: false,
          leaveOnStop: false
        }
      });

      if (result?.track) {
        return message.reply({
          embeds: [
            replyEmbed(
              "تمت إضافة طلبك",
              `**${result.track.title}**`
            )
          ]
        });
      }

      return message.reply(
        "ما قدرت ألقى الأغنية. جرّب اسمًا أو رابطًا مختلفًا."
      );
    } catch (error) {
      console.error("Play command error:", error);

      return message.reply(
        "تعذّر تشغيل الأغنية. راجع سجل الاستضافة لمعرفة السبب."
      );
    }
  }

  // ط = إيقاف وخروج
  if (command === "ط") {
    if (!queue) {
      return message.reply("ما فيه تشغيل حالي.");
    }

    try {
      queue.delete();

      savedVoiceChannels.delete(message.guild.id);
      saveState();

      return message.reply(
        "⏹️ تم إيقاف التشغيل وإخراجي من الروم."
      );
    } catch (error) {
      console.error("Stop command error:", error);
      return message.reply("ما قدرت أوقف التشغيل.");
    }
  }

  // س = تخطي
  if (command === "س") {
    if (!queue || !queue.currentTrack) {
      return message.reply(
        "ما فيه أغنية شغّالة عشان أتخطاها."
      );
    }

    try {
      queue.node.skip();
      return message.reply("⏭️ تم تخطي الأغنية.");
    } catch (error) {
      console.error("Skip command error:", error);
      return message.reply("ما قدرت أتخطى الأغنية.");
    }
  }
});

loadState();

client.login(TOKEN).catch((error) => {
  console.error("Discord login error:", error);
});
