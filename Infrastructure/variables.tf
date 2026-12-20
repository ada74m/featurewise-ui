variable "name_prefix" {
  description = "Prefixes every resource's name."
  type        = string
}

variable "services" {
  description = "The services the shell hosts, by id, each with its UI backend's URL, such as an API Gateway stage's invoke URL, and plain = false to show it only as its module renders it. The shell reaches each at /api/<id>/, and loads its module from /modules/<id>/index.js, which the service uploads to the shell's bucket."
  type = map(object({
    bff_url = string
    plain   = optional(bool, true)
  }))

  validation {
    condition     = alltrue([for id in keys(var.services) : can(regex("^[a-z0-9][a-z0-9-]*$", id))])
    error_message = "A service id is lower-case letters, digits and dashes, and can't start with _ or a dash."
  }
}

variable "default_address" {
  description = "Where / goes, such as /sample/things. Where there are demos, / is their home page instead."
  type        = string
}

variable "title" {
  description = "What the site is called, where there are demos, such as Featurewise demos: the bar across the top of every page says it, and leads home."
  type        = string
  default     = null
}

variable "site" {
  description = "The main site the demos belong to, such as { label = \"featurewise.dev\", url = \"https://featurewise.dev\" }: the bar across the top ends with a link to it. Without one, the bar has no such link."
  type = object({
    label = string
    url   = string
  })
  default = null
}

variable "sign_in" {
  description = "The environment's identity provider, as OpenID Connect endpoints, and the shell's client there, which has no secret: the shell signs in by the authorization code flow with PKCE. The logout URL includes whatever the provider needs, such as Cognito's client_id and logout_uri."
  type = object({
    authorize_url = string
    token_url     = string
    logout_url    = string
    client_id     = string
    scopes        = optional(list(string), ["openid"])
  })
}

variable "personas" {
  description = "Who a visitor can be, where the sign-in has personas, as the demos' does: each with its id, which the shell names in login_hint, a label, the demo it belongs to, which the persona bar shows it on, and its groups."
  type = list(object({
    id     = string
    label  = optional(string)
    demo   = optional(string)
    groups = optional(list(string), [])
  }))
  default = []
}

variable "demos" {
  description = "The demos, where a service has them, as the demos service's demos.json lists them: each with its id, the first part of its addresses, its title, topic, text (about, storySoFar, tryThis), personas, and reset link. The shell becomes their site: a bar linking to each, a home page listing them, and each one's text beside its pages, with its personas."
  type        = any
  default     = []
}

variable "domain" {
  description = "The shell's own host name, such as demos.featurewise.dev, and an ACM certificate for it, which CloudFront needs in us-east-1. The environment owns the DNS: it validates the certificate and points the name at the distribution (see the hosted_zone_id output). Without one, the shell is at its CloudFront address."
  type = object({
    name            = string
    certificate_arn = string
  })
  default = null
}

variable "frame_ancestors" {
  description = "The origins whose pages may show the shell in a frame, such as [\"https://featurewise.dev\"]. The shell's pages say so in their Content-Security-Policy. With none, no page may frame the shell."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for origin in var.frame_ancestors : can(regex("^https://[a-z0-9.-]+(:[0-9]+)?$", origin))])
    error_message = "A frame ancestor is an https origin, such as https://featurewise.dev, with no path."
  }
}

variable "persona" {
  description = "Who every visitor is, where the site offers no choice, such as a demo with one persona: the id of one of the personas. The shell signs visitors in as them, shows no switch between personas, and no pill unless it has a services page to open. Without one, visitors choose."
  type        = string
  default     = null
}

variable "logo" {
  description = "The path of an SVG to show in place of the Featurewise logo, in the bar across the top and the browser tab, such as a demo site's own mark. Without one, the shell shows the Featurewise logo."
  type        = string
  default     = null
}
