variable "name" {  
  type    = string
  default = "example"
}



# The script needs its blank lines and spaces.
locals {
  setup = <<-EOT
    echo "Hello ${var.name}"  


    echo "done"
  EOT   


  url = "https://${var.name}.example.com" // "quotes" don't matter here
}


output "setup" {
  value = local.setup 
}


